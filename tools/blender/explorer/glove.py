"""The glove: a thin skin drawn over the hand of hand.py.

A millimetre of close weave, cut in panels that go the way the muscles do and
pressed together edge to edge, so that a seam is a line and not a ridge. Along
the back of each finger lies a soft matt shield no thicker than a fingernail,
that ends in a round leaf over the knuckle; the four lie on one thinner leaf that
dips between them; under the hand a fine-ribbed skin that grips, open
where the hand folds. What is finer than the triangles is told by `fine`, which
only the bake asks for.
"""
from field import *
import hand
from hand import FINGERS, WRIST, Hand, stack

HAND = Hand()
SHIELD, GRIP, BOND, PAD, TRACE, BAND, UNDER, FOLD, WOVE = range(9)       # the columns of what a place is made of, weave where none is
THICK = F(.0007)
END = .0330                 # where it is made fast within the ring


# Working on a skin -----------------------------------------------------------
def softened(pts, closed=True, rounds=3):
    """An outline with its corners cut round (Chaikin)."""
    p = np.asarray(pts, float)
    for _ in range(rounds):
        q = np.roll(p, -1, 0) if closed else p[1:]
        b = p if closed else p[:-1]
        cut = np.stack([b * .75 + q * .25, b * .25 + q * .75], 1).reshape(-1, 2)
        p = cut if closed else np.concatenate([p[:1], cut, p[-1:]])
    return p


class Line:
    """A sewn line in some plane: how far off it a place is (under nought inside a closed one) and how far along."""

    def __init__(self, pts, closed=True, rounds=3):
        self.p = softened(pts, closed, rounds).astype(F)
        self.closed = closed
        self.lo, self.hi = self.p.min(0) - F(.012), self.p.max(0) + F(.012)

    def __call__(self, x, y):
        out, run = np.full(x.shape, .05, F), np.zeros(x.shape, F)
        near = (x > self.lo[0]) & (x < self.hi[0]) & (y > self.lo[1]) & (y < self.hi[1])
        if not near.any():
            return out, run
        x, y = x[near], y[near]
        a = self.p
        b = np.roll(a, -1, 0) if self.closed else a[1:]
        d2, at, inside = np.full(x.shape, 1e9, F), np.zeros(x.shape, F), np.zeros(x.shape, bool)
        L = 0.
        for (ax, ay), (bx, by) in zip(a, b):
            ex, ey = bx - ax, by - ay
            l2 = max(ex * ex + ey * ey, 1e-14)
            wx, wy = x - ax, y - ay
            t = np.clip((wx * ex + wy * ey) / l2, 0, 1)
            d = (wx - ex * t)**2 + (wy - ey * t)**2
            m = d < d2
            d2 = np.where(m, d, d2)
            at = np.where(m, F(L) + t * F(l2**.5), at)
            L += float(l2**.5)
            if self.closed:
                c = (ay > y) != (by > y)
                inside ^= c & (x < (bx - ax) * (y - ay) / (by - ay if by != ay else 1) + ax)
        d = np.sqrt(d2)
        out[near] = np.where(inside, -d, d) if self.closed else d
        run[near] = at
        return out, run


def hashed(i, j, k):
    h = (i * 374761393 + j * 668265263 + k * 2147483647) & 0xffffffff
    h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
    return ((h ^ (h >> 16)) & 0xffff).astype(F) / F(65535)


def noise(x, y, z):
    """Smooth, from -1 to 1."""
    i, j, k = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64), np.floor(z).astype(np.int64)
    u, v, w = x - i, y - j, z - k
    u, v, w = u * u * (3 - 2 * u), v * v * (3 - 2 * v), w * w * (3 - 2 * w)
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                out = out + (u if a else 1 - u) * (v if b else 1 - v) * (w if c else 1 - w) * hashed(i + a, j + b, k + c)
    return (out * 2 - 1).astype(F)


class Creases:
    """Folds that a joint has pressed into the leather, each drawn by itself, always in the same places."""

    def __init__(self, seed):
        self.r = np.random.default_rng(seed)
        self.lines = []

    def add(self, x0, y0, x1, y1, bow, deep, wide):
        t = np.linspace(-1, 1, 7)
        jit = self.r.normal(size=7) * .00016
        nx, ny = y1 - y0, x0 - x1
        n = np.hypot(nx, ny)
        c = (1 - t * t) * bow + jit
        self.lines.append((((x0 + x1) / 2 + (x1 - x0) / 2 * t + nx / n * c).astype(F), ((y0 + y1) / 2 + (y1 - y0) / 2 * t + ny / n * c).astype(F), deep, wide))

    def __call__(self, x, y):
        out = np.zeros(x.shape, F)
        for px, py, deep, wide in self.lines:
            m = (x > px.min() - .004) & (x < px.max() + .004) & (y > py.min() - .004) & (y < py.max() + .004)
            if not m.any():
                continue
            a, b = x[m], y[m]
            d2, at = np.full(a.shape, 1e9, F), np.zeros(a.shape, F)
            for k in range(len(px) - 1):
                ex, ey = px[k + 1] - px[k], py[k + 1] - py[k]
                t = np.clip(((a - px[k]) * ex + (b - py[k]) * ey) / (ex * ex + ey * ey), 0, 1)
                d = (a - px[k] - ex * t)**2 + (b - py[k] - ey * t)**2
                w = d < d2
                d2, at = np.where(w, d, d2), np.where(w, k + t, at)
            d = np.sqrt(d2)
            ends = np.sqrt(np.maximum(np.sin(np.pi * np.clip(at / (len(px) - 1), 0, 1)), 0))
            # pressed in along the line, the leather standing up a little on either side
            out[m] += F(deep) * ends * (F(.42) * np.exp(-((d - F(wide * 1.9)) / F(wide * 1.3))**2) - np.exp(-(d / F(wide))**2))
        return out



# What is where on each finger ------------------------------------------------
SEAM = 1.62                 # radians from the middle of the back: where the back panel meets the one below


def bones_at(d):
    return np.cumsum((0,) + tuple(d.bones))


def shielded(d, s):
    """Half the width of the shield, along the finger: one even strip, a little fuller at its joints."""
    b = bones_at(d)
    over = lambda at, reach: np.exp(-((s - at) / reach)**2)
    w = np.interp(s, b, d.wide) * (.76 if not d.thumb else .68) * (1 + .03 * over(b[1], .0100) + .03 * over(b[2], .0080))
    if not d.thumb:
        w = LEAF * d.wide[0] + (w - LEAF * d.wide[0]) * ramp(-.0040, .0260, s)      # out of the leaf on its knuckle
    # it ends in a round point short of the tip
    t = np.clip((s - b[3] + .0230) / .0120, 0, 1)
    # and the thumb's begins in one, over its second joint
    t = np.maximum(t, np.clip((b[1] - .0040 - s) / .0120, 0, 1)) if d.thumb else t
    return (w * np.sqrt(np.maximum(1 - t * t, 0)) - .004 * (t >= 1)).astype(F)


def folds_under(d, seed):
    """The skin's own lines on the inside of a joint: few, and always in the same places."""
    c = Creases(seed)
    rnd = c.r
    run = 0.
    for j in (1, 2):
        run += d.bones[j - 1]
        across = np.pi * d.wide[j]
        for off, deep, wide, reach in ((-.0016, .00020, .00042, .52), (.0010, .00026, .00046, .60)):
            for s in (1, -1):
                c.add(s * across * (1 - reach), run + off + rnd.normal() * .0003, s * across * 1.02, run + off * .8, .0005 * s * np.sign(off), deep, wide)
    return c


def drawn():
    """Where a thin glove draws, whatever the hand does: from the web up over the thumb's muscle, and across the wrist."""
    c = Creases(7)
    for x0, z0, x1, z1, bow, deep, wide in (
            # out of the web, over the muscle
            (-.0440, -.0561, -.0330, -.0281, .0020, .00050, .0015), (-.0405, -.0570, -.0268, -.0337, .0016, .00042, .0014), (-.0470, -.0496, -.0400, -.0252, .0014, .00040, .0013),
            (-.0365, -.0598, -.0250, -.0468, .0008, .00030, .0011), (-.0330, -.0234, -.0250, -.0122, -.0010, .00034, .0012),
            # where it bends back on the forearm: none goes all the way over
            (-.0260, -.0019, -.0050, .0006, -.0014, .00048, .0013), (-.0100, -.0049, .0150, -.0028, .0012, .00042, .0014), (.0060, .0016, .0250, .0040, .0012, .00050, .0013),
            (-.0210, .0062, .0070, .0052, .0010, .00046, .0013), (.0110, -.0092, .0245, -.0075, .0008, .00032, .0012), (-.0240, -.0094, -.0110, -.0086, -.0008, .00034, .0012), (.0120, .0082, .0230, .0074, -.0006, .00036, .0011),
            # and from the outer edge
            (.0290, -.0281, .0215, -.0178, .0008, .00034, .0013), (.0315, -.0374, .0240, -.0281, .0008, .00026, .0012)):
        c.add(x0, z0, x1, z1, bow, deep, wide)
    return c


DRAWN = drawn()
FOLDS = [folds_under(d, 40 + k) for k, d in enumerate(HAND.digits)]

# On the back, seen from above: x, z ------------------------------------------------
# how far each finger's leaf reaches behind its knuckle, up the bone of the palm
LEAVES = (.0164, .0194, .0180, .0142)
# one seam goes round the muscle of the thumb, from its web to the wrist
THENAR = Line([(-.0600, -.0729), (-.0410, -.0645), (-.0268, -.0505), (-.0200, -.0327), (-.0196, -.0131), (-.0230, .0060)], closed=False)
# and one down the outer side of the hand
OUTER = Line([(.0205, -.0692), (.0236, -.0570), (.0262, -.0421), (.0252, -.0252), (.0205, -.0103), (.0172, .0060)], closed=False)
WIRE = Line([(-.0205, -.0711), (-.0172, -.0524), (-.0112, -.0355), (-.0058, -.0252), (-.0040, -.0131), (-.0040, .0200)], closed=False)
TAG = (-.0040, -.0140, .0032, .0062)     # a contact at the end of it: x, z, and half its width and length
# what grips on the palm goes as the hand does: under the knuckles, down the outer edge, over the heel, round the thumb
PALM = Line([(-.0375, -.0748), (-.0230, -.0795), (-.0040, -.0809), (.0150, -.0776), (.0320, -.0697), (.0385, -.0561), (.0365, -.0355), (.0310, -.0168), (.0210, -.0065), (.0040, -.0033),
             (-.0150, -.0047), (-.0300, -.0122), (-.0420, -.0234), (-.0540, -.0365), (-.0500, -.0524), (-.0400, -.0617)])
# On the palm: the lines a hand folds along -------------------------------------------
HEART = Line([(.0520, -.0598), (.0300, -.0645), (.0080, -.0678), (-.0080, -.0748), (-.0190, -.0898)], closed=False)
HEAD = Line([(-.0520, -.0655), (-.0330, -.0636), (-.0140, -.0561), (.0080, -.0477), (.0300, -.0402), (.0500, -.0374)], closed=False)
LIFE = Line([(-.0520, -.0617), (-.0330, -.0612), (-.0170, -.0524), (-.0070, -.0374), (-.0050, -.0206), (-.0090, .0040)], closed=False)


def sleeved(p):
    """From the wrist into the ring, no wider than it needs."""
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    return stack(x, z, y, [
        (-.0060, -.0010, .0248, .0180, .0160, 2.2),
        (.0080, -.0013, .0262, .0188, .0176, 2.2),
        (.0190, -.0010, .0290, .0216, .0210, 2.2),
        (.0290, .0, .0330, .0272, .0268, 2.1),
        (.0440, .0, .0348, .0316, .0316, 2.0),
    ])


def shell(p):
    """The outside of the weave, before anything lies on it."""
    z = p[:, 2]
    d = HAND.flesh(p)
    s = smax(smax(sleeved(p), z - F(.0400), .001), F(-.0040) - z, .010)
    return smin(d, s, .006) - THICK


def ribbed(t, pitch):
    """Low waves with narrow troughs, from 0 to 1."""
    return np.sqrt(np.abs(np.cos(np.pi * t / F(pitch))) + F(.02))


LEAF = .88
def leaves(x, y, z):
    """The round ends of the fingers' shields over their knuckles, and the leaf they lie on: how far off each is."""
    top, below = np.full(x.shape, .05, F), None
    for f, long in zip(FINGERS, LEAVES):
        bx, by, bz = f['base']
        way = np.array([bx * .54 - bx, -.003 - bz])
        way /= np.hypot(*way)
        t = (x - F(bx)) * F(way[0]) + (z - F(bz)) * F(way[1])
        q = np.abs((x - F(bx)) * F(way[1]) - (z - F(bz)) * F(way[0]))
        for grown in (0, 1):
            half, end, round_ = LEAF * f['wide'][0] + .0030 * grown, long + .0052 * grown, .0158 + .002 * grown
            c = np.maximum(t - F(end - round_), 0) * F(half / round_)
            r = np.maximum(np.hypot(q, c) - F(half), F(-.0040) - t if grown else -1)
            r = np.maximum(r, F(by - .0010 - .0020 * grown) - y)
            if grown:
                below = r if below is None else smin(below, r, .0060)
            else:
                top = np.minimum(top, r)
    return top, below


# round the hand from the middle of its back, as far as a thread has to go
_a = np.linspace(-np.pi, np.pi, 721)
_run = np.concatenate([[0], np.cumsum(np.hypot(np.diff(.041 * np.sin(_a)), np.diff(.0165 * np.cos(_a))))])
_run -= _run[360]


def woven(u, v, cell):
    """Threads over and under one another, from 0 in the gaps to 1 on top."""
    a, b = u / F(cell), v / F(cell)
    i, j = np.floor(a), np.floor(b)
    s, t = (a - i) * 2 - 1, (b - j) * 2 - 1
    over = (i + j) % 2 < 1
    s, t = np.where(over, s, t), np.where(over, t, s)
    return np.sqrt(np.maximum(1 - F(.94) * s * s, 0)) * (F(.52) + F(.48) * np.cos(F(np.pi / 2) * t))


def skin(p, fine=False, stuff=False):
    """The glove, and what it is made of there."""
    p = p.astype(F)
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    n = len(p)
    make = np.zeros((n, 9), F)
    lift, fold = np.zeros(n, F), np.zeros(n, F)
    d = shell(p)
    dig = np.stack([hand.finger(p, f) for f in HAND.digits])
    nearest, off = dig.argmin(0), dig.min(0)
    e = F(.00016) if fine else F(.0006)
    edge = lambda r: ramp(e, -e, r)
    up, below = ramp(-.001, .005, y), ramp(-.0035, -.0085, y)
    on_hand = np.ones(n, F)

    # The palm -----------------------------------------------------------------
    heart, _ = HEART(x, z)
    head, _ = HEAD(x, z)
    life, _ = LIFE(x, z)
    line = np.minimum(np.minimum(heart, head), life)
    palm, _ = PALM(x, z)
    grip = np.maximum(palm, F(.0013) - line) + (1 - below) * F(.1)
    # ribs go across the pull: along the palm, and round the ball of the thumb
    ball = np.hypot(x + F(.052), z + F(.010))
    course = np.where((x < F(-.0040)) & (z > F(-.0640) - F(.5) * (x + F(.017))), ball, z * F(.97) + x * F(.22) + F(2.4) * x * x)
    rib = ribbed(course, .00105)

    # The seams of the back -------------------------------------------------------
    thenar, _ = THENAR(x, z)
    outer, _ = OUTER(x, z)
    seams = np.minimum(np.where(up > .02, np.minimum(thenar, outer), .05), .05)
    # between back and palm, down both edges of the hand
    rim = np.abs(y + F(.0050))
    seams = np.minimum(seams, np.where(np.abs(x) > .020, rim, .05))

    # What lies over the knuckles, which the shields of the fingers run out of -------
    shield, under = leaves(x, y, z)
    if fine:
        wu = np.interp(np.arctan2(x / F(.041), (y + F(.004)) / F(.0165)), _a, _run).astype(F)
        wv = z.copy()
    flex = np.zeros(n, F)          # how much of the shield is let into, to bend
    if fine:
        for f in FINGERS:
            bx, _, bz = f['base']
            m = np.abs(x - F(bx)) < .012
            k = z - F(bz) - F(.0020) + F(9) * (x - F(bx))**2
            g = np.abs(k / F(.0019) - np.round(k / F(.0019))) * F(.0019)
            flex = np.maximum(flex, ramp(.00042, .00016, g) * ramp(.0058, .0050, np.abs(k)) * m)

    # Each finger ---------------------------------------------------------------------
    for i, f in enumerate(HAND.digits):
        m = (nearest == i) & (off < .006)
        if not m.any():
            continue
        q = p[m]
        a, s, kth = f.unrolled(q)
        at = bones_at(f)
        w = np.interp(s, at, f.wide).astype(F)
        aa, u = np.abs(a), a * w
        own = ramp(.0010, .0080, s) if not f.thumb else ramp(f.bones[0] - .012, f.bones[0] - .002, s)
        # the shield down its back
        r = np.abs(u) - shielded(f, s)
        shield[m] = np.where(s > 0, r, shield[m])
        under[m] = np.where(s > 0, np.maximum(under[m], s - F(.0120)), under[m])
        if f.thumb:
            shield[m] = r
        if fine:
            for j, count in ((1, 5), (2, 3)):
                k = s - F(at[j]) + F(16) * u * u * (1 if j == 1 else .6)
                g = np.abs(k / F(.00165) - np.round(k / F(.00165))) * F(.00165)
                half = F(.00165 * (count - 1) / 2 + .0005)
                flex[m] = np.maximum(flex[m], ramp(.00040, .00015, g) * ramp(half + F(.0004), half, np.abs(k)))
        # the seam down either side of it, and round its tip
        side = np.abs(aa - F(SEAM)) * w
        side = np.where(s > f.length - F(.0045), .05, side)
        seams[m] = np.where(own > .5, side, np.minimum(seams[m], side + F(.004) * (1 - own)))
        # what grips below: a pad to each bone, open at the joints
        v = (np.pi - aa) * w
        ends = [(.0135, at[1] - .0016), (at[1] + .0016, at[2] - .0013), (at[2] + .0013, at[3] - .0010)] if not f.thumb else \
            [(at[1] - .0150, at[1] - .0016), (at[1] + .0018, at[2] - .0015), (at[2] + .0015, at[3] - .0012)]
        best = np.full(len(q), .05, F)
        for s0, s1 in ends:
            half, c = F((s1 - s0) / 2), F((s0 + s1) / 2)
            ex, ey = np.abs(v) - w * F(1.02) + F(.003), np.abs(s - c) - half + F(.003)
            best = np.minimum(best, np.hypot(np.maximum(ex, 0), np.maximum(ey, 0)) + np.minimum(np.maximum(ex, ey), 0) - F(.003))
        grip[m] = np.where(own > .5, best, np.minimum(grip[m] + F(.02) * own, best))
        rib[m] = np.where(own > .5, ribbed(s + F(5) * v * v, .00105), rib[m])
        # the pad that a glass can feel, on the three that point and pinch
        if i in (0, 1, 4):
            c = F(f.length - .0098)
            t = np.sqrt((v / F(.0052))**2 + ((s - c) / F(.0066))**2) - 1
            pad = t * F(.0056)
            make[m, PAD] = edge(pad)
            grip[m] = np.maximum(grip[m], F(.0007) - pad)
        if fine:
            fold[m] += FOLDS[i](u, s) * own
            wu[m] = np.where(own > .5, u, wu[m])
            wv[m] = np.where(own > .5, s, wv[m])

    band = np.abs(z - F(.0150)) - F(.0034)
    gate = ramp(.0085, .0065, z)
    make[:, SHIELD] = edge(shield) * gate
    make[:, UNDER] = edge(under) * gate * (1 - make[:, SHIELD])
    make[:, GRIP] = edge(grip) * gate * (1 - make[:, SHIELD]) * (1 - make[:, UNDER])
    make[:, BAND] = edge(band)
    # as thick as they are: what lies on the weave is let into it by most of that
    lift += F(.00052) * ramp(.0001, -.0008, shield) * gate + F(.00026) * ramp(.0001, -.0005, under) * gate + F(.00022) * ramp(.0002, -.0006, grip) * gate
    lift += F(.00030) * ramp(.0002, -.0005, band)
    if fine:
        wire, _ = WIRE(x, z)
        tag = np.sqrt(((x - F(TAG[0])) / F(TAG[2]))**4 + ((z - F(TAG[1])) / F(TAG[3]))**4)**F(.5) - 1
        tag = np.where(up > .5, tag * F(TAG[2]), .05)
        wire = np.where(up > .5, wire, .05) + F(.05) * make[:, UNDER]
        make[:, TRACE] = np.maximum(ramp(.00042, .00030, wire) * gate, ramp(.0001, -.0001, tag)) * (1 - make[:, SHIELD])
        lift += F(.00010) * make[:, TRACE] + F(.00016) * ramp(.0001, -.0002, tag)
        lift -= F(.00018) * np.exp(-(tag / F(.00022))**2)
        # pressed flat along the seam, and a hair's breadth open
        seams = seams + F(.05) * np.maximum(np.maximum(make[:, SHIELD], make[:, UNDER]), ramp(.0090, .0100, z))
        make[:, BOND] = ramp(.0013, .0011, seams)
        lift -= F(.00013) * np.exp(-(seams / F(.00021))**2) + F(.00005) * make[:, BOND]
        lift -= F(.00020) * flex * make[:, SHIELD]
        for r in (shield, under, grip, band):
            lift -= F(.00012) * np.exp(-((r - F(.00022)) / F(.00020))**2) * (gate if r is not band else 1)
        lift += F(.00011) * (rib - F(.6)) * make[:, GRIP] * ramp(-.0003, -.0009, grip)
        lift += F(.00007) * np.sin(z * F(2 * np.pi / .0014)) * make[:, BAND] * ramp(-.0004, -.0009, band)
        # the weave, which shows faintly through what is only pressed on to it
        bare = (1 - make[:, SHIELD]) * (1 - make[:, GRIP]) * (1 - make[:, BAND]) * (1 - F(.72) * make[:, UNDER]) * (1 - F(.55) * make[:, BOND]) * (1 - make[:, PAD])
        make[:, WOVE] = woven(wu, wv, .00112)
        lift += F(.00016) * (make[:, WOVE] - F(.55)) * bare
        # where the palm folds
        fold -= F(.00022) * np.exp(-(line / F(.00045))**2) * below * gate * ramp(.05, .02, np.abs(x))
        # the weave gives a little: broad and low, never a wrinkle
        fold += F(.00012) * noise(x * 130, y * 130, z * 70) * (1 - make[:, SHIELD]) * ramp(.0120, .0060, z)
        fold += DRAWN(x, z) * ramp(-.004, .004, y) * (1 - make[:, SHIELD])
        make[:, FOLD] = fold / F(.0003) - flex * make[:, SHIELD] - np.exp(-(seams / F(.0003))**2)
    d = d - lift - fold
    return (d, make) if stuff else d
