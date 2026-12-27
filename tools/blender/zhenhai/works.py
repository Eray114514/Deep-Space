"""Middle scale of the dockyard: what lies between a ten kilometre member and
the one kilometre bays that mounts.py sets down on it.

A face is never one plate. `bank` breaks it into unequal sheets of half a
kilometre to two and a half, standing proud of a darker bed, with wells of
plant, louvre banks and lit galleries between them. The large flat tops it
leaves are what the bays are fitted to. All sizes in metres.
"""
import math
import numpy as np
from kit import Frame, Patch, Soup, cap, loft, shade, unit
from surfaces import P

LIT = np.array([1., .62, .30, -3.2], 'f')
COLD = np.array([.62, .86, 1., -3.2], 'f')
FIRE = np.array([1., .05, .02, -10.], 'f')
GLASS = np.array([.181, .082, .044, 1.], 'f')
OFFICE = np.array([.019, .041, .068, 1.], 'f')
PANEL = np.array([.020, .021, .024, 2.], 'f')
P.update(hull=np.array([.205, .216, .228, 0.], 'f'), hull2=np.array([.130, .139, .150, 0.], 'f'), pale=np.array([.385, .392, .390, 0.], 'f'),
         white=np.array([.62, .615, .59, 0.], 'f'), dark=np.array([.078, .084, .092, 0.], 'f'), graphite=np.array([.046, .049, .055, 0.], 'f'),
         gap=np.array([.020, .022, .026, 0.], 'f'), primer=np.array([.205, .078, .052, 0.], 'f'), oxide=np.array([.16, .055, .038, 0.], 'f'),
         steel=np.array([.30, .31, .32, .25], 'f'), rail=np.array([.155, .16, .165, .25], 'f'))
# Safety orange after thirty years of sun: for anything larger than a house.
P['rust'] = np.array([.255, .098, .038, 0.], 'f')
P['bronze'] = np.array([.150, .105, .070, .25], 'f')
MACHINES = ('dark', 'graphite', 'hull2', 'steel', 'dark', 'hull', 'graphite', 'bronze', 'dark', 'hull2')


def fine(s):
    """The layer that is only fetched, and only drawn, on the way in."""
    if not hasattr(s, 'detail'):
        s.detail = Soup(s.name)
        s.detail.detail = s.detail
    return s.detail


class Member:
    """Straight axis from p0 to p1. a runs across, b out, t along it."""

    def __init__(self, p0, p1, out):
        self.o = np.asarray(p0, 'd')
        d = np.asarray(p1, 'd') - self.o
        self.L = float(np.linalg.norm(d))
        self.d = d / self.L
        out = np.asarray(out, 'd')
        self.n = unit(out - (out @ self.d) * self.d)
        self.e = np.cross(self.n, self.d)

    def at(self, a, b, t):
        a, b, t = np.broadcast_arrays(np.asarray(a, 'd'), np.asarray(b, 'd'), np.asarray(t, 'd'))
        return self.o + a[..., None] * self.e + b[..., None] * self.n + t[..., None] * self.d

    def face(self, b=0., a=0., t=0.):
        """Frame on the outer side: u along the member, v across it."""
        return Frame(self.at(a, b, t), self.d, np.cross(self.n, self.d))


def prism(s, m, poly, t0, t1, coat, dress=None, ends=(True, True), k=(1., 1.), cuts=()):
    """Convex section swept along a member. dress maps a side to a callable
    taking its patch: u runs round the section, v along the member."""
    poly = np.asarray(poly, 'd')
    ts = [t0, *cuts, t1]
    rings = np.array([m.at(poly[:, 0] * g, poly[:, 1] * g, t) for t, g in zip(ts, np.interp(ts, (t0, t1), k))])

    def side(p, i, j):
        draw = (dress or {}).get(j, (dress or {}).get('*'))
        if draw: draw(p)
        else: s.rect(p, 0, 0, p.w, p.h, 0, coat[j] if isinstance(coat, (list, tuple)) else coat)
    loft(s, rings, side)
    c = coat[0] if isinstance(coat, (list, tuple)) else coat
    if ends[0]: facing(s, rings[0], -m.d, shade(c, .8))
    if ends[1]: facing(s, rings[-1], m.d, shade(c, .8))
    return rings


def facing(s, ring, out, coat, big=850.):
    """Flat end. A large one is plated, with wells, inside its own outline."""
    cap(s, ring, coat, out)
    ring, out = np.asarray(ring, 'd'), unit(out)
    side = np.roll(ring, -1, 0) - ring
    k = int(np.argmax(np.linalg.norm(side, axis=1)))
    u = unit(side[k])
    v = np.cross(out, u)
    q = np.stack([(ring - ring[k]) @ u, (ring - ring[k]) @ v], axis=1)
    area = .5 * np.sum(q[:, 0] * np.roll(q[:, 1], -1) - q[:, 1] * np.roll(q[:, 0], -1))
    lo, hi = q.min(0), q.max(0)
    if abs(area) < big * big * .8 or min(hi - lo) < big * .55: return
    if area < 0: q = q[::-1]
    e = np.roll(q, -1, 0) - q
    n = np.stack([-e[:, 1], e[:, 0]], 1) / np.maximum(1e-9, np.linalg.norm(e, axis=1))[:, None]
    f = Frame(ring[k], u, v)
    rng = s.rng
    for x0, x1, y0, y1 in split(rng, lo[0], hi[0], lo[1], hi[1], big):
        corners = np.array([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
        depth = ((corners[:, None] - q[None]) * n[None]).sum(2)
        t = min(1., big / 700.)
        if depth.min() < 20 * t: continue
        g = tile(f, x0 + 18 * t, y0 + 18 * t, x1 - 18 * t, y1 - 18 * t, 0)
        r = rng.random()
        if min(g.w, g.h) < 160 * t: plate(s, g, 0, 0, g.w, g.h, 0, 30 * t, coat)
        elif r < .22: well(s, g, 0, 0, g.w, g.h, 80 * t, rng, coat, P['gap'], t)
        elif r < .34: louvres(s, g, 0, 0, g.w, g.h, 60 * t, rng, coat, P['gap'], t)
        else: plate(s, g, 0, 0, g.w, g.h, 0, rng.uniform(30, 90) * t, shade(coat, rng.uniform(.95, 1.3)), 12. * t)


def block(s, pts, axis, a0, a1, tone, big=900., **kw):
    """Convex outline carried along an axis, plated all round."""
    pts, axis = np.asarray(pts, 'd'), np.asarray(axis, 'd')
    rings = np.array([pts + axis * a0, pts + axis * a1])
    t = min(1., big / 700.)
    loft(s, rings, lambda p, i, j: bank(s, p, s.rng, big, (24 * t, 80 * t), 46. * t, tone, **kw))
    facing(s, rings[0], -axis, P[tone], big)
    facing(s, rings[1], axis, P[tone], big)


def box(a, b, w, h, c=0.):
    """Section of a beam centred on (a, b) with its corners cut by c."""
    w, h = w * .5, h * .5
    if not c: return [(a - w, b - h), (a + w, b - h), (a + w, b + h), (a - w, b + h)]
    return [(a - w + c, b - h), (a + w - c, b - h), (a + w, b - h + c), (a + w, b + h - c), (a + w - c, b + h),
            (a - w + c, b + h), (a - w, b + h - c), (a - w, b - h + c)]


def plate(s, p, x0, y0, x1, y1, c0, c1, coat, bevel=None, side=None):
    """Sheet with a cut edge that catches the light."""
    b = min((c1 - c0) * .5, (x1 - x0) * .2, (y1 - y0) * .2) if bevel is None else bevel
    s.slab(p, x0, y0, x1, y1, c0, c1 - b, shade(coat, .5) if side is None else side, top=False)
    s.slab(p, x0, y0, x1, y1, c1 - b, c1, shade(coat, 1.12), inset=b, cap=coat)


def split(rng, x0, x1, y0, y1, big, level=0):
    """Unequal zones with straight joints."""
    w, h = x1 - x0, y1 - y0
    if level > 7 or max(w, h) < big * rng.uniform(.55, 1.25): return [(x0, x1, y0, y1)]
    t = rng.choice((.5, .42, .58, .34, .66, .28))
    if w > h * rng.uniform(.8, 1.3): return split(rng, x0, x0 + w * t, y0, y1, big, level + 1) + split(rng, x0 + w * t, x1, y0, y1, big, level + 1)
    return split(rng, x0, x1, y0, y0 + h * t, big, level + 1) + split(rng, x0, x1, y0 + h * t, y1, big, level + 1)


def runs(rng, a, b, step, share=1.):
    """Uneven stretches along a line."""
    while a < b - step * .5:
        w = min(step * rng.uniform(.55, 1.6), b - a)
        if rng.random() < share: yield a, a + w * rng.uniform(.74, .94)
        a += w


def machines(s, p, x0, y0, x1, y1, c, high, rng, size=150., share=.86):
    """Halls and plant on the floor of a well."""
    s = fine(s)
    y = y0
    while y < y1 - size * .4:
        d = min(size * rng.uniform(.5, 1.3), y1 - y)
        for a, b in runs(rng, x0, x1, size * 1.6, share):
            h = high * rng.choice((.25, .4, .4, .6, .85))
            tone = P[MACHINES[int(rng.integers(len(MACHINES)))]]
            s.slab(p, a, y, b, y + d * .9, c, c + h, tone, inset=min(h * .12, size * .04))
            if h > high * .5 and b - a > size * .6:
                s.slab(p, a + (b - a) * .2, y + d * .2, a + (b - a) * .7, y + d * .66, c + h, c + h * 1.35, shade(tone, 1.3), inset=size * .02)
        y += d + size * rng.uniform(.04, .2)


def mains(s, p, x0, y0, x1, y1, c, rng, along='y', share=1., u=1.):
    """Pipe mains laid side by side with saddles."""
    s = fine(s)
    if along == 'x':
        w = getattr(p, 'w', 0.)
        return mains(s, p.turned(), y0, w - x1, y1, w - x0, c, rng, 'y', share, u)
    x = x0
    while x < x1 - 8 * u:
        d = min(float(rng.choice((14, 20, 26, 38, 56))) * u, x1 - x)
        tone = P[('steel', 'pale', 'hull2', 'bronze', 'steel', 'dark')[int(rng.integers(6))]]
        if rng.random() < share:
            a, b = y0 + rng.uniform(0, 30) * u, y1 - rng.uniform(0, 30) * u
            s.tube(p.at(x + d * .5, a, c + d * .6), p.at(x + d * .5, b, c + d * .6), d * .5, tone, seg=8, caps=False)
            y = np.arange(a + 60 * u, b - 20 * u, 300. * u)
            if len(y): s.slab(p, x - 2 * u, y, x + d + 2 * u, y + 12 * u, c, c + d * 1.25, P['rail'])
        x += d + float(rng.choice((6, 10, 24))) * u


def tile(f, x0, y0, x1, y1, c=0.):
    """Rectangle of a frame as a patch with its own extent."""
    return Patch(f.at(x0, y0, c), f.at(x1, y0, c), f.at(x1, y1, c), f.at(x0, y1, c))


def frame(s, p, x0, y0, x1, y1, w, c0, c1, coat):
    """Rim of a recess."""
    plate(s, p, x0, y0, x1, y0 + w, c0, c1, coat)
    plate(s, p, x0, y1 - w, x1, y1, c0, c1, coat)
    plate(s, p, x0, y0 + w, x0 + w, y1 - w, c0, c1, coat)
    plate(s, p, x1 - w, y0 + w, x1, y1 - w, c0, c1, coat)


def well(s, p, x0, y0, x1, y1, c, rng, coat, floor, u=1.):
    rim = min(x1 - x0, y1 - y0) * rng.uniform(.07, .12)
    frame(s, p, x0, y0, x1, y1, rim, 0, c, coat)
    a0, a1, b0, b1 = x0 + rim, x1 - rim, y0 + rim, y1 - rim
    s.rect(p, a0, b0, a1, b1, u, floor)
    if rng.random() < .5 and a1 - a0 > 200 * u:
        m = a0 + (a1 - a0) * rng.uniform(.3, .5)
        mains(s, p, a0 + 8 * u, b0, m, b1, u, rng, u=u)
        a0 = m + 14 * u
    machines(s, p, a0 + 8 * u, b0 + 10 * u, a1 - 8 * u, b1 - 10 * u, u, c * 1.15, rng, max(150. * u, (b1 - b0) / 7))
    n = int((b1 - b0) / rng.uniform(260, 420) / u)
    if n > 1:
        y = b0 + (b1 - b0) * np.arange(1, n) / n
        fine(s).slab(p, x0 + rim, y - 11 * u, x1 - rim, y + 11 * u, c * .72, c * .95, P['hull2'], bottom=True)


def louvres(s, p, x0, y0, x1, y1, c, rng, coat, floor, u=1.):
    rim = min(x1 - x0, y1 - y0) * .08
    frame(s, p, x0, y0, x1, y1, rim, 0, c, coat)
    a0, a1, b0, b1 = x0 + rim, x1 - rim, y0 + rim, y1 - rim
    s.rect(p, a0, b0, a1, b1, u, floor)
    s = fine(s)
    n = max(4, int((b1 - b0) / 46. / u))
    y = b0 + (b1 - b0) * (np.arange(n) + .22) / n
    s.slab(p, a0, y, a1, y + (b1 - b0) / n * .42, u, c * .66, P['dark'], inset=2. * u)
    k = max(2, int((a1 - a0) / 260. / u))
    x = a0 + (a1 - a0) * np.arange(1, k) / k
    s.slab(p, x - 7 * u, b0, x + 7 * u, b1, u, c * .8, P['rail'])


def storeys(s, p, x0, y0, x1, y1, c, rng, coat, warm=True, pitch=62.):
    """Glazed decks behind projecting floors. Rooms are drawn by the finish."""
    u = pitch / 62.
    rim = min(24. * u, (y1 - y0) * .1)
    frame(s, p, x0, y0, x1, y1, rim, 0, c, coat)
    a0, a1 = x0 + rim, x1 - rim
    if a1 - a0 < 4 * u: return
    n = max(1, round((y1 - y0 - 2 * rim) / pitch))
    h = (y1 - y0 - 2 * rim) / n
    y = y0 + rim + h * np.arange(n)
    s.rect(p, a0, y0 + rim, a1, y1 - rim, u, P['gap'])
    s = fine(s)
    s.rect(p, a0, y + h * .30, a1, y + h, 2. * u, GLASS if warm else OFFICE)
    s.slab(p, a0, y, a1, y + h * .30, u, c * np.where(np.arange(n) % 3 > 0, .92, 1.05), P['hull2'], inset=3. * u, bottom=True)
    m = max(2, int((x1 - x0) / rng.uniform(190, 330) / u))
    x = x0 + (x1 - x0) * np.arange(1, m) / m
    s.slab(p, x - 5 * u, y0 + rim, x + 5 * u, y1 - rim, u, c * .98, P['hull'], inset=2. * u)


# Where a pilot passes within a few hundred metres: point -> bool, set by the
# part being built. Sheets there are covered in turn, and blank ends worked.
NEAR = None


def close(point):
    return NEAR is not None and NEAR(point)


def own(point):
    """Dice of its own for work added to a finished layout."""
    return np.random.default_rng(int(np.abs(np.asarray(point) * (7.3, 13.1, 29.7)).sum() * 10) % 2 ** 31)


def worked(s, p, x0, y0, x1, y1, c, coat, module=30.):
    """Covers of a plain sheet: unequal, close jointed, a grille or a hatch here
    and there, and the service main that feeds them."""
    f = Frame(p.at(x0, y0, c), p.u, p.v)
    w, h, g = x1 - x0, y1 - y0, fine(s)
    rng = own(p.at((x0 + x1) * .5, (y0 + y1) * .5, c))
    m, k = min(w, h) * .035, module / 30.
    g.rect(f, m, m, w - m, h - m, .03, shade(coat, .42))
    for a, b, d, e in split(rng, m, w - m, m, h - m, module * 1.5):
        a, b, d, e = a + .28 * k, b - .28 * k, d + .28 * k, e - .28 * k
        r, tone, z = rng.random(), shade(coat, rng.uniform(.86, 1.1)), rng.uniform(.3, .9) * k
        if r < .13 and min(b - a, e - d) > 9 * k:
            g.slab(f, a, d, b, e, 0, .12 * k, P['gap'], inset=0)
            y = np.arange(d + .9 * k, e - 1.3 * k, 1.9 * k)
            g.slab(f, a + .8 * k, y, b - .8 * k, y + .9 * k, .1 * k, .55 * k, P['graphite'], inset=.12 * k)
            for q in (a, b - .8 * k): g.slab(f, q, d, q + .8 * k, e, 0, .8 * k, tone, inset=.12 * k)
            continue
        g.slab(f, a, d, b, e, 0, z, tone, inset=.16 * k)
        if r > .8 and min(b - a, e - d) > 10 * k:
            q, t = min(b - a, e - d) * .5, rng.uniform(.2, .5)
            x, y = a + (b - a - q) * t, d + (e - d - q) * t
            plate(g, f, x, y, x + q, y + q, z, z + .9 * k, shade(tone, .82), .25 * k)
            g.slab(f, x + q * .2, y + q * .44, x + q * .8, y + q * .56, z + .9 * k, z + 1.15 * k, P['steel'], inset=.05 * k)
    y = h * rng.uniform(.2, .8)
    for i in range(int(rng.integers(1, 4))):
        g.slab(f, m, y + i * 1.5 * k, w - m, y + (i * 1.5 + .8) * k, .5 * k, 1.5 * k, P[('steel', 'dark', 'rail')[i]], inset=.22 * k)
    x = np.arange(m + 5 * k, w - m - 2 * k, 13 * k)
    if len(x): g.slab(f, x, y - .8 * k, x + 1.1 * k, y + (i * 1.5 + 1.6) * k, .3 * k, 1.75 * k, P['graphite'], inset=.1 * k)


def gable(s, f, w, h, v, floors, coat):
    """Blank end of a block: covers, a glazed stair, a door at its foot."""
    rng, g = own(f.at(w * .5, h * .5, 0)), fine(s)
    worked(s, f, 0, h * .03, w, h * .97, 0, coat, module=max(8., 62. * v))
    x, t = w * rng.uniform(.2, .6), 30. * v
    z = 9. * v
    g.slab(f, x - 4 * v, 0, x + t + 4 * v, h * .93, 0, z, shade(coat, .8), inset=v)
    y = h * .93 * (np.arange(max(1, floors)) + .3) / max(1, floors)
    lit = (y > 24 * v) & (rng.random(len(y)) < .8)
    tall = .55 * h * .93 / max(1, floors)
    if lit.any(): g.rect(f, x, y[lit], x + t, y[lit] + tall, z + .4 * v, GLASS if rng.random() < .6 else OFFICE)
    if (~lit).any(): g.rect(f, x, y[~lit], x + t, y[~lit] + tall, z + .4 * v, P['gap'])
    g.slab(f, x + t * .47, 24 * v, x + t * .53, h * .93, z, z + 2.2 * v, P['hull2'], inset=.3 * v)
    g.slab(f, x, 0, x + t, 21 * v, z, z + 2 * v, P['graphite'], inset=.3 * v)
    g.slab(f, x - 5 * v, 23 * v, x + t + 5 * v, 26 * v, z, z + 16 * v, P['hull2'], inset=.4 * v, bottom=True)


def bank(s, p, rng, big=1500., rise=(36., 110.), gap=54., tone='hull', bed=None, wells=.17, lit=.0, vents=.07, alt=.1, warm=True):
    """The face of a member, in sheets. Under 700 the whole vocabulary shrinks."""
    w, h = p.w, p.h
    u = min(1., big / 700.)
    base = P[tone]
    bed = shade(base, .36) if bed is None else P[bed]
    if min(w, h) < 150 * u:
        s.rect(p, 0, 0, w, h, 0, base)
        return
    s.rect(p, 0, 0, w, h, 0, bed)
    # Paint lots of several sheets: refits leave whole reaches darker.
    lots = [(*q, rng.choice((.62, .76, .9, 1., 1., 1.07))) for q in split(rng, 0., w, 0., h, big * 2.6)]
    for x0, x1, y0, y1 in split(rng, 0., w, 0., h, big):
        g = min(gap * rng.choice((.5, .8, 1., 1.6)), .12 * min(x1 - x0, y1 - y0))
        a, b, c, d = x0 + g * .5, x1 - g * .5, y0 + g * .5, y1 - g * .5
        z = rng.uniform(*rise) * min(1., min(b - a, d - c) / 420. / u)
        mx, my = (x0 + x1) * .5, (y0 + y1) * .5
        lot = next((q[4] for q in lots if q[0] <= mx <= q[1] and q[2] <= my <= q[3]), 1.)
        coat = shade(base, lot * rng.uniform(.93, 1.07))
        if rng.random() < alt: coat = P[{'hull': 'pale', 'pale': 'hull', 'hull2': 'hull', 'graphite': 'hull2', 'dark': 'hull2'}.get(tone, tone)]
        small = min(b - a, d - c) < 210 * u
        r = rng.random()
        if not small and r < wells: well(s, p, a, c, b, d, max(z, 60. * u), rng, coat, bed, u)
        elif not small and r < wells + vents: louvres(s, p, a, c, b, d, max(z, 44. * u), rng, coat, bed, u)
        elif not small and r < wells + vents + lit: storeys(s, p, a, c, b, d, max(z, 46. * u), rng, coat, warm if rng.random() < .8 else not warm, 62. * u)
        else:
            plate(s, p, a, c, b, d, 0, z, coat, min(z * .4, 16. * u))
            here = min(b - a, d - c) > 24 and close(p.at(mx, my, 0))
            edge = min(z * .4, 16. * u) + .6
            if here: worked(s, p, a + edge, c + edge, b - edge, d - edge, z, coat)
            if not small and rng.random() < .55:
                # A second lift over part of the sheet: doublers, not lids.
                m = min(b - a, d - c) * rng.uniform(.06, .16)
                u0, u1 = sorted((rng.choice((.0, .18, .4)), rng.choice((.62, .84, 1.))))
                x, y = a + m + (b - a - 2 * m) * u0, a + m + (b - a - 2 * m) * u1
                up, over = z + rng.uniform(16, 44) * u, shade(coat, rng.uniform(.9, 1.08))
                plate(fine(s), p, x, c + m, y, d - m, z, up, over)
                edge = (up - z) * .5 + .4
                if here and min(y - x, d - c - 2 * m) > 2 * edge + 16: worked(s, p, x + edge, c + m + edge, y - edge, d - m - edge, up, over)


def house(s, f, x0, y0, x1, y1, high, rng, tone='hull', lit=True, mast=False, floor=95.):
    """Block of rooms on a deck: two or three masses side by side, each with its
    own height and line, glazed along the long sides between solid ends."""
    v = floor / 95.
    long = x1 - x0 >= y1 - y0
    # g runs along the block; its normal stays that of the deck.
    g = Frame(f.at(x0, y0, 0), f.u, f.v) if long else Frame(f.at(x1, y0, 0), f.v, -f.u)
    w, d = (x1 - x0, y1 - y0) if long else (y1 - y0, x1 - x0)
    n = 3 if w > d * 1.5 and rng.random() < .7 else 2
    cuts = np.cumsum(rng.dirichlet([5.] * n)) * w
    order = rng.permutation([1., rng.uniform(.52, .78), rng.uniform(.3, .5)][:n])
    a, best = 0., None
    for b, k in zip(cuts, order):
        h = high * k
        c0, c1 = (0., d) if k == 1. else (d * rng.uniform(0, .16), d * rng.uniform(.8, 1.))
        coat = shade(P[tone], rng.uniform(.84, 1.14))
        lip = min(5. * v, h * .05)
        plate(s, g, a, c0, b, c1, 0, h, coat, lip, coat)
        floors = int(h / floor)
        end = min(26. * v, (b - a) * .16)
        if lit and floors and b - a > 60 * v:
            y = h * (np.arange(floors) + .42) / (floors + .3)
            for q, c in ((-1, c0), (1, c1)):
                if rng.random() < .25: continue
                lo, hi = sorted((c + q * 2.4 * v, c - q * v))
                fine(s).slab(g, a + end, lo, b - end, hi, y, y + 25 * v, GLASS if rng.random() < .55 else OFFICE, top=False)
                lo, hi = sorted((c + q * 9 * v, c - q * v))
                fine(s).slab(g, a + end * .7, lo, b - end * .7, hi, y - 8 * v, y, P['hull2'], bottom=True)
                x = np.arange(a + end, b - end + 1, max(70. * v, (b - a - 2 * end) / 9))
                fine(s).slab(g, x - 4 * v, lo, x + 4 * v, hi, y[0] - 8 * v, min(h - lip, y[-1] + 34 * v), P[tone])
        if close(g.at((a + b) * .5, (c0 + c1) * .5, h)):
            i = int(np.argmin(np.abs(cuts - b)))
            for at, u1, start, foot in ((a, -g.v, c1, order[i - 1] * high if i else 0.), (b, g.v, c0, order[i + 1] * high if i + 1 < n else 0.)):
                if h - foot > floor * .8: gable(s, Frame(g.at(at, start, foot), u1, g.n), c1 - c0, h - foot, v, int((h - foot) / floor), coat)
        # Parapet, then what stands behind it.
        t = min(9. * v, (b - a) * .05)
        for xa, ya, xb, yb in ((a + lip, c0 + lip, b - lip, c0 + lip + t), (a + lip, c1 - lip - t, b - lip, c1 - lip), (a + lip, c0 + lip + t, a + lip + t, c1 - lip - t), (b - lip - t, c0 + lip + t, b - lip, c1 - lip - t)):
            fine(s).slab(g, xa, ya, xb, yb, h, h + 14 * v, coat)
        machines(s, g, a + lip + 2 * t, c0 + lip + 2 * t, b - lip - 2 * t, c1 - lip - 2 * t, h - v, high * .1, rng, size=min(80. * v, (c1 - c0) * .3), share=.6)
        if k == 1.: best = (a + (b - a) * rng.uniform(.25, .75), c0 + (c1 - c0) * rng.uniform(.25, .75), h)
        a = b
    if mast:
        o = g.at(*best)
        top = o + g.n * high * rng.uniform(.4, .8)
        fine(s).tube(o, top, 9. * v, P['pale'], seg=8, r1=3. * v)
        fine(s).slab(Frame(o + (top - o) * .55, g.u, g.v), -30 * v, -3 * v, 30 * v, 3 * v, 0, 5 * v, P['rail'], bottom=True)
        fine(s).slab(Frame(top, g.u, g.v), -4 * v, -4 * v, 4 * v, 4 * v, 0, 8 * v, FIRE)
    return high


def girder(s, m, wide, deep, chord, rng, bay=1500., t0=0., t1=None, tone='hull', web='hull2', ends=True):
    """Box girder open on its sides: four solid chords, deep frames, and shear
    panels in some of the bays. Heavy members only, no lattice."""
    t1 = m.L if t1 is None else t1
    for a in (-1, 1):
        for b in (-1, 1):
            prism(s, m, box(a * (wide - chord) * .5, b * (deep - chord) * .5, chord, chord, chord * .16), t0, t1, P[tone],
                  dress={2: lambda p: bank(s, p, rng, 900., (14., 40.), 26., tone, wells=.05),
                         4: lambda p: bank(s, p, rng, 900., (14., 40.), 26., tone, wells=.05),
                         0: lambda p: bank(s, p, rng, 900., (14., 40.), 26., tone, wells=.05),
                         6: lambda p: bank(s, p, rng, 900., (14., 40.), 26., tone, wells=.05)} if chord > 260 else None)
    n = max(2, round((t1 - t0) / bay))
    ts = np.linspace(t0, t1, n + 1)
    for i, t in enumerate(ts[1:-1]):
        h = chord * rng.uniform(.5, .9)
        for a in (-1, 1): prism(s, m, box(a * (wide - chord * .8) * .5, 0, chord * .6, deep - chord * 1.6), t - h * .5, t + h * .5, P[web])
        for b in (-1, 1): prism(s, m, box(0, b * (deep - chord * .8) * .5, wide - chord * 1.6, chord * .6), t - h * .5, t + h * .5, P[web])
    for i in range(n):
        for a in (-1, 1):
            if rng.random() < .45:
                prism(s, m, box(a * (wide - chord) * .5, 0, chord * .34, deep - chord * 1.9), ts[i] + chord * .5, ts[i + 1] - chord * .5, P['dark'],
                      dress={1: lambda p: bank(s, p, rng, 800., (10., 30.), 30., 'dark', wells=.3), 3: lambda p: bank(s, p, rng, 800., (10., 30.), 30., 'dark', wells=.3)})
    # The run of plant through the middle.
    prism(s, m, box(0, 0, wide * .34, deep * .30, chord * .1), t0, t1, P['graphite'])


def flood(s, at, target, power=1., reach=2400., coat=COLD):
    """Work light: a lens on its mount, and what bake.py lays on the paint."""
    at, target = np.atleast_2d(at), np.atleast_2d(target)
    size = max(1.2, reach * .011)
    for p, q in zip(*np.broadcast_arrays(at, target)):
        d = unit(q - p)
        u = unit(np.cross((0, 0, 1) if abs(d[2]) < .9 else (0, 1, 0), d))
        f = Frame(p, u, np.cross(d, u))
        fine(s).slab(f, -size * 1.5, -size * .7, size * 1.5, size * .7, -size, 0, P['dark'], bottom=True)
        fine(s).rect(f, -size * 1.3, -size * .5, size * 1.3, size * .5, size * .05, coat)
        s.lamp(p + d * size, d, coat is COLD, power, reach)


def plaque(s, f, x, y, high, row, cell=None, coat=None, rim=.13):
    """Name board standing on a plate, centred on x, y. `row` is a line of
    LEGENDS in zhenhai-surfaces.js, `cell` one of the four squares of a line."""
    aspect = 1. if cell is not None else (2.2, 9.43, 2.4, 4., 6., 8., 6., 4.)[row]
    w, t = high * aspect, high * rim
    s.slab(f, x - w * .5 - t, y - high * .5 - t, x + w * .5 + t, y + high * .5 + t, 0, t * .8, P['graphite'], inset=t * .25)
    frame(fine(s), f.moved(0, 0, t * .8), x - w * .5 - t * .5, y - high * .5 - t * .5, x + w * .5 + t * .5, y + high * .5 + t * .5, t * .22, 0, t * .3, P['hull'])
    a, b = (0., 1.) if cell is None else (cell * .25, cell * .25 + .25)
    q = f.at([x - w * .5, x + w * .5, x + w * .5, x - w * .5], [y - high * .5, y - high * .5, y + high * .5, y + high * .5], t * .84)
    s.add(q, (*(P['white'] if coat is None else coat)[:3], 4. + row), uv=[[a, 0], [b, 0], [b, 1], [a, 1]])


def lamps(s, points, size, coat=LIT, normal=None):
    """Running lights as real lenses."""
    for q in np.atleast_2d(points):
        n = unit(normal if normal is not None else q)
        u = unit(np.cross((0, 0, 1) if abs(n[2]) < .9 else (0, 1, 0), n))
        s.slab(Frame(q, u, np.cross(n, u)), -size, -size * .4, size, size * .4, 0, size * .3, coat)
