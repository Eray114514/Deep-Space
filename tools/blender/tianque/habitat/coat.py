"""The work jacket on its hanger, cut piece by piece: trunk, sleeves, a collar that is
turned down, a fly with its zip, pockets, ribbed hem and cuffs.

Frame: x across it, y up, z out from the wall; the peg is at the origin. Every piece is
a surface of two numbers, and what is sewn on follows the surface it is sewn to.
"""
from joinery import *

HANGER = [(-.190, -.152, .080), (-.100, -.106, .080), (0, -.080, .080), (.100, -.106, .080), (.190, -.152, .080)]
CLOTH, RIB, LINING, TRIM = JACKET, (.036, .041, .037), (.115, .082, .050), (.055, .064, .056)
NECK, HEM = -.086, -.735                   # where the trunk begins and ends


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def trunk(a, t, lift=0.0):
    """a: round the body, 0 in front, a quarter at the wearer's left, a half at the back. t: 0 at the neck, 1 at the hem."""
    a, t = np.broadcast_arrays(np.asarray(a, float), np.asarray(t, float))
    ang = 2 * math.pi * a
    c, s = np.cos(ang), np.sin(ang)
    fall = np.clip(t / .17, 0, 1)                            # the shoulders: wider and wider, along the hanger they lie on
    wide = .068 + (.212 - .068) * fall + .016 * smoothstep(.17, .75, t) - .012 * smoothstep(.88, 1, t)
    deep = .047 + .018 * fall - .004 * smoothstep(.6, 1, t)
    e = 1.0 - .22 * smoothstep(.1, .5, t)
    x = wide * np.sign(s) * np.abs(s) ** e
    z = .081 + deep * np.sign(c) * np.abs(c) ** (e * .92)
    bar = np.interp(.068 + .144 * fall, [q[0] for q in HANGER[2:]] + [.212], [q[1] for q in HANGER[2:]] + [-.176]) + .021
    chest = NECK - .012 - .128 * fall
    at = chest + (bar - chest) * np.abs(s) ** 1.5
    level = lambda q: NECK + (HEM - NECK) * q
    y = level(t) + (at - level(np.minimum(t, .17))) * (1 - smoothstep(.17, .62, t))
    # folds: from the ends of the shoulders towards the middle, then straight down, deeper towards the hem
    f = 2 * math.pi * (a * 9 + .22 * np.sin(t * 4.2 + a * 9) + .16 * np.sin(a * 31))
    ridge = lambda q: 1 - np.abs(np.sin(q / 2)) ** .75
    down = smoothstep(.14, .75, t) * (1 - .75 * smoothstep(.92, .965, t))
    amount = .0135 * down * (.45 + .55 * np.sin(a * 2 * math.pi * 2 + 1.1) ** 2) * (1 - .55 * np.exp(-((np.minimum(a, 1 - a)) / .045) ** 2))
    drag = .0055 * np.exp(-((t - .33) / .16) ** 2) * ridge(2 * math.pi * (t * 7.5 + np.abs(x) * 9 + .3 * np.sin(x * 21))) * smoothstep(.02, .12, np.abs(x))
    small = .0011 * np.sin(x * 83 + 3 * np.sin(y * 37)) * np.sin(y * 71 + 2 * np.sin(x * 41)) * smoothstep(.06, .25, t)
    out = amount * (ridge(f) - .40) + drag + small + lift
    nx, nz = s * deep / np.hypot(s * deep, c * wide), c * wide / np.hypot(s * deep, c * wide)
    x, z = x + nx * out, z + nz * out
    return np.stack([x, y, np.maximum(z, .0045)], -1)


def sleeve(side, a, t, lift=0.0):
    """t: 0 inside the shoulder, 1 at the cuff. It hangs a little forward, and creases where the elbow was."""
    a, t = np.broadcast_arrays(np.asarray(a, float), np.asarray(t, float))
    ang = 2 * math.pi * a
    k = lambda v: np.interp(t, [0, .05, .12, .20, .34, .52, .72, .90, 1], v)
    cx, cy, cz = k([.150, .183, .206, .221, .235, .244, .247, .243, .240]), k([-.158, -.172, -.203, -.248, -.335, -.445, -.565, -.672, -.730]), k([.080, .080, .081, .083, .086, .088, .094, .102, .108])
    r = k([.020, .043, .0525, .0540, .0530, .0500, .0465, .0430, .0370])
    lean = k([1.15, .95, .62, .34, .14, .05, 0, 0, 0])        # the rings turn from the line of the shoulder to lying flat
    elbow = np.exp(-((t - .55) / .13) ** 2)
    ridge = lambda q: 1 - np.abs(np.sin(q / 2)) ** .8
    creases = .0090 * elbow * (ridge(2 * math.pi * (t * 15 + .45 * np.sin(ang + .8 * side) + .2 * np.sin(ang * 2))) - .4) * (.55 + .45 * np.cos(ang - 2.2 * side))
    long_ = .0055 * smoothstep(.10, .30, t) * (1 - smoothstep(.86, .93, t)) * np.sin(ang * 3 + t * 7 + side) + .0035 * np.sin(ang * 5 - t * 11 + 2 * side) * smoothstep(.1, .25, t) * (1 - smoothstep(.86, .93, t))
    rest_ = .0060 * np.exp(-((t - .84) / .05) ** 2) * ridge(2 * math.pi * (t * 26 + .2 * np.sin(ang * 2)))      # it has slid down over the cuff
    rr = r + creases + long_ + rest_ + lift
    dx, dz = rr * np.cos(ang), rr * .84 * np.sin(ang)
    x = side * (cx + dx * np.cos(lean))
    y = cy + dx * np.sin(lean)
    return np.stack([x, y, np.maximum(cz + dz, .0040)], -1)


def skin(k, f, us, vs, fin, col, scale=(1, 1), inside=False):
    """A surface as a mesh: u runs along its rows. It faces away from the middle of its piece, or `inside` towards it."""
    U, V = np.meshgrid(us, vs)
    p = f(U, V)
    n, m = len(us), len(vs)
    faces = [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(m - 1) for i in range(n - 1)]
    round_ = np.linspace(0, 1, 33)[:-1]
    middle = np.stack([f(round_, np.full(32, v)).mean(axis=0) for v in vs])
    q = np.array(faces)
    flat_ = p.reshape(-1, 3)
    normal = np.cross(flat_[q[:, 2]] - flat_[q[:, 0]], flat_[q[:, 3]] - flat_[q[:, 1]])
    if (np.einsum('ij,ij->', normal, flat_[q].mean(axis=1) - middle[q[:, 0] // n]) < 0) != inside:
        faces = [a[::-1] for a in faces]
    uv = np.stack([U * scale[0], V * scale[1]], -1).reshape(-1, 2)
    k.solid('coat', p.reshape(-1, 3), faces, fin, col, [uv[i] for q in faces for i in q])


def patch(k, f, u0, u1, v0, v1, col, high=.0030, fin='canvas', n=(18, 18), scale=(1, 1), rim=.07):
    """A piece sewn on: its edge goes down into what carries it."""
    def g(U, V):
        if np.ptp(V) == 0 and len(np.shape(V)) == 1:           # (asked for the middle of the piece)
            return f(U, V, 0.0)
        a, b = (U - u0) / (u1 - u0), (V - v0) / (v1 - v0)
        edge = np.minimum(np.minimum(a, 1 - a), np.minimum(b, 1 - b))
        return f(U, V, -.0015 + (high + .0015) * np.sqrt(np.clip(edge / rim, 0, 1)))
    ends = lambda a, b, m: np.concatenate([[a, a + (b - a) * .008, a + (b - a) * .03], np.linspace(a + (b - a) * .07, b - (b - a) * .07, m), [b - (b - a) * .03, b - (b - a) * .008, b]])
    skin(k, g, ends(u0, u1, n[0]), ends(v0, v1, n[1]), fin, col, scale)


def build(k):
    """Drawn with z towards the room."""
    with k.whole():
        # from the front, a runs to the right hand of who looks: rows run with a, so the faces look out
        ts = np.concatenate([np.linspace(0, .17, 15), np.linspace(.17, .93, 46)[1:]])
        skin(k, trunk, np.linspace(0, 1, 121), ts[::-1], 'canvas', CLOTH, (1.1, .66))
        skin(k, lambda a, t: trunk(a, t, .0030 - .0016 * np.cos(a * 2 * math.pi * 80) * smoothstep(.930, .94, t)), np.linspace(0, 1, 321), np.array([1.0, .998, .99, .965, .940, .932, .930]), 'wool', RIB, (1.1, .66))
        # its lining, as far as one can look in at the neck and at the hem
        skin(k, lambda a, t: trunk(a, t, -.0040), np.linspace(0, 1, 97), np.array([0, .03, .08, .15, .22]), 'canvas', LINING, (1.1, .66), True)
        skin(k, lambda a, t: trunk(a, t, -.0035), np.linspace(0, 1, 97), np.array([.86, .93, 1.0]), 'canvas', LINING, (1.1, .66), True)
    for side in (-1, 1):
        with k.whole():
            us, vs = np.linspace(0, 1, 49), np.concatenate([np.linspace(0, .2, 12), np.linspace(.2, .92, 62)[1:]])
            f = lambda a, t, lift=0.0, s=side: sleeve(s, a, t, lift)
            skin(k, f, us, vs, 'canvas', CLOTH, (.36, .60))
            skin(k, lambda a, t: f(a, t, .0016 - .0014 * np.cos(a * 2 * math.pi * 23)), np.linspace(0, 1, 185), np.array([.918, .922, .935, .965, .99, 1.0]), 'wool', RIB, (.36, .60))
            skin(k, lambda a, t: f(a, t, -.0045), us, np.array([1.0, .96, .90]), 'canvas', LINING, (.36, .60), True)
            seam = np.array([f(a, .070 + .022 * math.cos(2 * math.pi * a), .0006) for a in np.linspace(0, 1, 41)])
        k.rope([tuple(p) for p in seam], .0016, 'canvas', TRIM, 6)
    collar(k)
    # the fly: a flap over the zip, stitched down on one side
    patch(k, lambda a, t, lift: trunk(a, t, lift), -.021, .018, .010, .925, CLOTH, .0052, n=(10, 60), scale=(1.1, .66), rim=.16)
    for a in (-.017,):
        k.rope([tuple(trunk(a, t, .0056)) for t in np.linspace(.02, .92, 46)], .0007, 'canvas', (.16, .17, .15), 5)
    p = trunk(.021, .055, .0035)
    k.slab((p[0] - .0035, p[1] - .030, p[2] - .001), (p[0] + .0035, p[1], p[2] + .0022), 'steel', STEEL, .001)
    k.slab((p[0] - .0050, p[1] - .004, p[2] - .002), (p[0] + .0050, p[1] + .010, p[2] + .0035), 'steel', GUN, .0015)
    # a pocket on the chest with a flap, two with slanting mouths below
    f = lambda a, t, lift: trunk(a, t, lift)
    patch(k, f, .046, .112, .285, .455, CLOTH, .0036, scale=(1.1, .66))
    patch(k, f, .043, .115, .262, .322, TRIM, .0072, scale=(1.1, .66))
    q = trunk(.079, .309, .0078)
    k.turned(tuple(q), [(.0052, 0), (.0052, .0012), (.0040, .0020), (0, .0020)], 'steel', GUN, 20, (.2, 0, 1))
    for s in (-1, 1):
        g = lambda a, t, lift, s=s: trunk(s * a, t + (a - .09) * 1.15, lift)
        patch(k, g, .083, .099, .60, .795, TRIM, .0046, n=(6, 24), scale=(1.1, .66), rim=.2)
    # a name tape over the heart's pocket: the surveyors' colour
    patch(k, f, -.108, -.052, .285, .318, (.44, .13, .022), .0022, n=(10, 4), scale=(1.1, .66))


def collar(k):
    """Stands up round the neck and is turned down over itself; its points lie on the chest."""
    n = 61
    a = np.linspace(.030, .970, n)
    base = trunk(a, np.full(n, .012))
    mid = np.array([0, 0, .081])
    out = base - mid; out[:, 1] = 0
    out /= np.linalg.norm(out, axis=1)[:, None]
    front = np.minimum(a, 1 - a)
    open_ = np.exp(-((front - .03) / .07) ** 2)               # towards the opening it leans outward and comes down lower
    stand = .036 - .010 * open_
    side = np.abs(np.sin(2 * math.pi * a)) ** 1.3                # over the shoulders it lies nearly flat
    drop = (.056 + .020 * open_) * (1 - .86 * side)
    flare = .010 + .016 * open_ + .024 * side
    back = np.exp(-((a - .5) / .2) ** 2)                      # at the back it must keep clear of the wall
    flare = flare * (1 - .45 * back)
    wave = .0022 * np.sin(a * 41) * (1 - open_)
    up = np.array([0, 1, 0])
    prof = [(-.0025, 0, 0), (-.0020, .5, 0), (-.0005, .86, .02), (.0030, 1.0, .10), (.0068, 1.02, .22), (.0102, .94, .36), (.0125, .72, .52), (.0140, .30, .74), (.0150, -.25, .92), (.0155, -.75, 1.0), (.0150, -1.0, 1.0)]
    rows = []
    for d, h, g in prof:
        y = np.where(h > -.0001, stand * h, drop * h * .62)
        rows.append(base + out * (d + flare * g + wave * g)[:, None] + up * y[:, None])
    last = rows[-1]                                           # the edge is turned under, so it has a thickness
    for d, h in ((-.0016, -.0012), (-.0036, .0006), (-.0042, .010), (-.0046, .024)):
        rows.append(last + out * d + up * (h * np.where(h > .001, 1 - .92 * side, 1))[:, None])
    rows = np.array(rows)
    long = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(rows[4], axis=0), axis=1))])
    run_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(rows[:, n // 2], axis=0), axis=1))])
    m = len(rows)
    faces = [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(m - 1) for i in range(n - 1)]
    a_, b_, c_ = rows[6, n // 4], rows[6, n // 4 + 1], rows[7, n // 4]
    if np.dot(np.cross(b_ - a_, c_ - a_), out[n // 4] + up) < 0:
        faces = [q[::-1] for q in faces]
    uv = [(long[i] + 3, run_[j]) for j in range(m) for i in range(n)]
    with k.whole():
        k.solid('collar', rows.reshape(-1, 3), faces, 'canvas', TRIM, [uv[i] for q in faces for i in q])
        for e, s in ((0, 1), (n - 1, -1)):                    # its two ends are closed
            ring = [tuple(r[e]) for r in rows]
            half = m // 2
            f = [(i, i + 1, m - 2 - i, m - 1 - i) for i in range(half - 1)]
            k.mesh(ring, f if s < 0 else [q[::-1] for q in f], 'canvas', TRIM)
    # the loop it might hang by, and a tape at the back of the neck
    b = base[n // 2]
    k.slab((-.022, b[1] - .006, b[2] + .0045), (.022, b[1] + .016, b[2] + .0062), 'print', (.50, .47, .40), .0006, 1)
