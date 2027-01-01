"""The far end of the stores: what one sees first on the way out of the lift. In the middle
the mouth of the goods tunnel, an eight-sided tube that runs on into the station for
thirty metres, frame after frame, each with its light behind it; a load waits half way
down on its sled. Either side of it a lesser lock that is shut, and over the one on the
right the cab of whoever works the sleds. Piers from floor to ceiling stand between them.

Drawn as someone sees it who faces that wall: X to the right, Y up, Z towards him, nought
at the wall (berth z = -220).
"""
from forge import *
from portals import CAST, DEEP, EDGE, LEAF_LOW, LEAF_UP, bar, eight, lamps, lock, sweep

STORES_END = 184 + STORES_W
MOUTH = (4.30, 5.70, 1.35)                 # half breadth, height and cut corner of the tunnel
LOCK_U, LOCK = 11.05, (2.45, 3.95, .74)    # the locks beside it
TUBE, LENGTH = 7, 4.8                      # so many frames, so far apart
WALL_Z = .30                               # face of the wall's plates
LINING = (.330, .338, .345)


def build(k):
    with k.into('Stores'):
        with k.frame((0, -22, -STORES_END), (1, 0, 0), (0, 1, 0)):
            mouth(k)
            tunnel(k)
            load(k, -2 * LENGTH - 3.2)
            barrier(k)
            for s in (1, -1):
                with k.at(mirror=None if s > 0 else 'x'):
                    with k.at(x=LOCK_U, z=WALL_Z):
                        lock(k, LOCK, 1.55, 'T2' if s > 0 else 'T3', AMBER if s > 0 else ICE)
                        with k.lying(z=-.1):
                            k.plate(rect(-LOCK[0] - .2, -.42, LOCK[0] + .2, .75), .010, .010, 'tread', DARK_ALLOY, .006)
                    piers(k)
                    wall(k, s)
            cab(k)
            washer(k)
            over(k)


# ---------------------------------------------------------------- the tunnel

def mouth(k):
    """One casting, a metre and a half deep."""
    rows = [(1.95, WALL_Z - .1), (1.95, 1.26), (1.90, 1.34), (1.12, 1.34), (1.08, 1.30), (1.08, 1.18), (1.02, 1.18), (1.02, 1.30), (.98, 1.34), (.90, 1.34), (.84, 1.30), (.10, -.06), (.05, -.13), (0, -.20), (0, -.72), (.05, -.78), (.34, -.80), (.34, -1.02), (.20, -1.06)]
    cols = [CAST, EDGE, IRON, EDGE, DEEP, DEEP, DEEP, EDGE, IRON, EDGE, IRON, EDGE, EDGE, CAST, EDGE, DEEP, None, DEEP]
    sweep(k, MOUTH, rows, 'graphite', cols)
    sweep(k, MOUTH, [rows[16], rows[17]], 'lamp', [tuple(c * .5 for c in DAY)])
    lamps(k, MOUTH, .30, -.91, (-1, .22), DAY, 20)
    # the joints of the casting, and where it is bolted down
    a, h, c = MOUTH
    for s in (-1, 1):
        for y in (1.5, 3.1):
            k.box((s * (a + 1.14), y - .010, 1.335), (s * (a + 1.90), y + .010, 1.342), 'graphite', INK, only=['+z'])
        for y in (.55, 2.3, 3.9):
            k.lathe((s * (a + 1.52), y, 1.34), (0, 0, 1), [(.085, 0), (.085, .016), (.075, .024), (.045, .024), (.040, .014), (0, .014)], 'alloy', DARK_ALLOY, n=28)
    for x in (-1.9, 0, 1.9):
        k.lathe((x, h + 1.52, 1.34), (0, 0, 1), [(.085, 0), (.085, .016), (.075, .024), (.045, .024), (.040, .014), (0, .014)], 'alloy', DARK_ALLOY, n=28)
    k.text('T1', .46, 'print', (.330, .342, .352), font='light', align='l', x=a + 1.20, y=.98 + 2.3, z=1.34)
    # the threshold
    with k.lying():
        k.plate(rect(-a - 1.0, -1.30, a + 1.0, .74), .012, .012, 'tread', DARK_ALLOY, .008)
        k.sheet(rect(-a + .15, -1.05, a - .15, -.99), .0135, 'signal', tuple(c * .30 for c in ICE))


def tunnel(k):
    end = -1.06 - TUBE * LENGTH
    a, h, c = MOUTH
    for i in range(TUBE):
        z1, z0 = -1.06 - i * LENGTH, -1.06 - (i + 1) * LENGTH
        # lining: lower and upper plates and the ceiling, a joint half way
        for p, q in ((z1, (z0 + z1) / 2 + .02), ((z0 + z1) / 2 - .02, z0 + .55)):
            sweep(k, MOUTH, [(.20, p), (.20, q)], 'shell', [LINING])
        sweep(k, MOUTH, [(.26, z1), (.26, z0)], 'graphite', [INK])
        # a frame with its light on the far side of it
        f = z0 + .55
        sweep(k, MOUTH, [(.20, f), (.05, f), (0, f - .05), (0, f - .37), (.05, f - .42), (.20, f - .44), (.20, f - .55)], 'graphite', [IRON, EDGE, CAST, EDGE, DEEP, None])
        sweep(k, MOUTH, [(.18, f - .445), (.18, f - .54)], 'lamp', [tuple(v * .62 for v in DAY)])
        lamps(k, MOUTH, .12, f - .47, (-1, .22), DAY, 15 if i < TUBE - 1 else 8)
        # pipes and a cable tray along the left, a rail for hands on the right
        for y, r, col in ((1.05, .070, ALLOY), (1.27, .070, ALLOY), (1.50, .045, DARK_ALLOY)):
            k.cyl((-a - .05, y, z1), (-a - .05, y, z0), r, 'alloy', col, n=14, caps=(False, False))
        bar(k, -a - .20, -a + .10, .92, 1.64, z0 + .95, z0 + 1.07, 'graphite', IRON, .02)
        k.cyl((a + .06, .98, z1 - .1), (a + .06, .98, z0 + .7), .032, 'alloy', ALLOY, n=12, caps=(False, False))
    # the floor: plates, two rails let into it, a line of light between them
    with k.lying():
        for i in range(TUBE):
            y0 = 1.30 + i * LENGTH if i else 1.06
            y1 = 1.30 + (i + 1) * LENGTH
            for p, q in ((-a - .22, -1.72), (-1.28, 1.28), (1.72, a + .22)):
                k.plate(rect(p, y0 + .015, q, y1 - .015), 0, .03, 'graphite', (.110, .115, .120), .006)
            k.sheet(rect(-.045, y0 + 1.1, .045, y1 - 1.1), .0015, 'signal', tuple(v * .34 for v in ICE))
        for s in (-1, 1):
            k.sheet(rect(s * 1.5 - .24, 1.06, s * 1.5 + .24, 1.3 + TUBE * LENGTH), -.10, 'graphite', INK)
            k.box((s * 1.5 - .055, 1.06, -.10), (s * 1.5 + .055, 1.3 + TUBE * LENGTH, -.012), 'steel', STEEL, only=['+z', '+x', '-x'])
    # a door shuts it at the far end
    k.sheet(eight(MOUTH, .3), end - .1, 'graphite', IRON)
    for y0, y1, col in ((.05, 2.55, LEAF_LOW), (2.65, h - .1, LEAF_UP)):
        m = [(-a + .15, y0), (a - .15, y0), (a - .15, min(y1, h - c)), *([(a - c, y1), (-a + c, y1)] if y1 > h - c else [(-a + .15, y1)]), *([(-a + .15, h - c)] if y1 > h - c else [])]
        k.plate(m if y1 > h - c else rect(-a + .15, y0, a - .15, y1), end + .05, .1, 'shell', col, .03)


def load(k, z):
    """A container as the tunnel is made for them, on its sled: seen dark against the light behind it."""
    shape, long = (3.12, 4.72, .98), 6.4
    lift = .46
    def at(d, zz):
        a, h, c = shape
        a, h0, h1, c = a + d, lift - d * .6, h + d, c + d * .586
        b = .62 + d * .586
        return [(-a + b, h0, zz), (a - b, h0, zz), (a, h0 + b, zz), (a, h1 - c, zz), (a - c, h1, zz), (-a + c, h1, zz), (-a, h1 - c, zz), (-a, h0 + b, zz)]
    def ring(a, b, fin, col):
        k.mesh([*a, *b], [(j, (j + 1) % 8, 8 + (j + 1) % 8, 8 + j) for j in range(8)], fin, col)
    body, trim = (.048, .100, .114), (.170, .176, .182)
    # the end that looks at the stores: a frame, a field set back in it
    k.mesh([*at(-.52, z), *at(-.10, z)], [(j, (j + 1) % 8, 8 + (j + 1) % 8, 8 + j)[::-1] for j in range(8)], 'graphite', trim)
    ring(at(-.10, z), at(0, z - .12), 'graphite', EDGE)
    ring(at(0, z - .12), at(0, z - .85), 'graphite', trim)
    ring(at(0, z - .85), at(-.07, z - .92), 'graphite', EDGE)
    ring(at(-.07, z - .92), at(-.07, z - long + .92), 'shell', body)
    ring(at(0, z - long + .85), at(0, z - long), 'graphite', trim)
    k.mesh(at(-.52, z - .16), [tuple(range(8))], 'shell', body)
    k.mesh([*at(-.52, z), *at(-.52, z - .16)], [(j, (j + 1) % 8, 8 + (j + 1) % 8, 8 + j) for j in range(8)], 'graphite', DEEP)
    for x in (-1.25, 1.25):
        k.plate(rect(x - 1.02, 1.28, x + 1.02, 3.86), z - .10, .06, 'shell', tuple(v * 1.12 for v in body), .02)
        k.cyl((x * .22, 1.5, z - .05), (x * .22, 3.7, z - .05), .026, 'alloy', DARK_ALLOY, n=12)
    k.text('TQ 0417', .30, 'print', (.420, .440, .450), font='light', align='l', x=.42, y=3.32, z=z - .10)
    for s in (-1, 1):
        for y, col in ((3.98, ICE), (1.02, AMBER)):
            k.sheet(rect(s * 2.20 - .16, y - .022, s * 2.20 + .16, y + .022), z + .004, 'signal', tuple(v * .7 for v in col))
        bar(k, s * 1.5 - .42, s * 1.5 + .42, .02, lift + .04, z - long + .2, z + .14, 'graphite', IRON, .03)
    bar(k, -2.2, 2.2, .14, .40, z - .22, z + .22, 'graphite', GRAPHITE, .04)


def barrier(k):
    """One bar at the height of a hand, and a line of amber in it: no way on for people."""
    a, z, y = MOUTH[0], .62, .99
    for s in (-1, 1):
        bar(k, s * (a + .62) - .15, s * (a + .62) + .15, 0, 1.20, z - .16, z + .16, 'graphite', GRAPHITE, .025)
        k.sheet(rect(s * (a + .62) - .06, 1.02, s * (a + .62) + .06, 1.032), z + .1610, 'signal', tuple(v * .8 for v in AMBER))
    k.prism_x([(y - .075, z - .035), (y - .050, z + .045), (y + .050, z + .045), (y + .075, z - .035)], -a - .5, a + .5, 'graphite', IRON)
    for p in np.linspace(-a + .2, a - .2, 8):
        k.sheet(rect(p - .30, y - .007, p + .30, y + .007), z + .0465, 'signal', tuple(v * .55 for v in AMBER))


# ---------------------------------------------------------------- beside it

def piers(k):
    """Between the mouths and at the sides: what carries the ceiling. They lean back as they rise."""
    for x, w, d in ((7.28, .62, 1.9), (14.85, .55, 1.25)):
        lo, hi = d, d - .42
        pts = lambda y, q: [(x - w, y, 0), (x - w, y, q - .14), (x - w + .14, y, q), (x + w - .14, y, q), (x + w, y, q - .14), (x + w, y, 0)]
        stops = [(0, lo), (2.6, lo), (2.66, lo), (6.2, lo - .16), (6.26, lo - .16), (11, hi)]
        for (y0, q0), (y1, q1) in zip(stops, stops[1:]):
            p, q = pts(y0, q0), pts(y1, q1)
            joint = y1 - y0 < .1
            if joint:
                p, q = pts(y0, q0 - .03), pts(y1, q1 - .03)
            k.mesh(p + q, [(j, j + 1, 7 + j, 6 + j) for j in range(5)], 'graphite', INK if joint else IRON)
        k.prism_x([(0, 0), (0, d + .05), (.16, d + .05), (.21, d), (.21, 0)], x - w - .05, x + w + .05, 'graphite', GRAPHITE, caps=True)
        # a narrow field down its front with a line of light at the foot of it
        k.plate(rect(x - w + .26, .42, x + w - .26, 2.38), lo + .022, .022, 'graphite', EDGE, .008)


def wall(k, s):
    """Few plates, large ones, between the piers; a beam with the light for the locks under it."""
    for u0, u1 in ((6.3, 6.66), (7.9, 14.3), (15.4, 17.3)):
        top, hole = (5.80 if s > 0 else 11, [[(LOCK_U + x, y + .01) for x, y in eight(LOCK, .5)][::-1]]) if u0 == 7.9 else (11, ())
        k.sheet(rect(u0, 0, u1, top), WALL_Z - .25, 'graphite', INK, hole)
    u0, u1 = 7.94, 14.26
    m = [(LOCK_U + x, y) for x, y in eight(LOCK, .93)]
    top = 5.18
    k.plate([(u0, 0), m[0], m[1], m[2], m[3], m[4], m[5], (u1, 0), (u1, top), (u0, top)], WALL_Z, .25, 'shell', PANEL, .012)
    for a, b in ((15.44, 17.26),):
        k.field([rect(a, .1, b, 3.0), rect(a, 3.0, b, top)], WALL_Z, .25, 'shell', PANEL, gap=.02, bevel=.012)
    # the beam
    z = WALL_Z
    for a, b in ((u0 - .04, u1 + .04), (15.4, 17.3)):
        k.prism_x([(top + .02, 0), (top + .02, z + .55), (top + .12, z + .78), (top + .52, z + .78), (top + .60, z + .70), (top + .60, 0)], a, b, 'graphite', IRON)
        with k.frame((0, top + .018, z + .60), (1, 0, 0), (0, 0, 1)):
            k.channel_light(a + .25, -.035, b - .25, .035, 0, DAY, None, depth=.03, gain=.5)
            k.light('area', ((a + b) / 2, 0, .02), (0, -.35, 1), DAY, 58 * (b - a), size=b - a - .5, size_y=.08, spread=math.radians(150))
    if s < 0:
        # on the left: one great plate, leaning back with the piers
        k.plate(rect(u0, top + .66, u1, 9.2), z - .02, .2, 'shell', PANEL, .014)
        k.plate(cut(u0 + .5, top + 1.15, u1 - .5, 8.6, .4), z + .03, .05, 'shell', PALE, .012)
    k.plate(rect(15.44, top + .66, 17.26, 9.2), z - .02, .2, 'shell', PANEL, .014)


def washer(k):
    """A trough hung across the last bay, its lamp turned to the wall: nobody in the stores sees it lit."""
    for x0, x1 in ((-5.9, -.1), (.1, 5.9)):
        k.prism_x([(9.02, 3.30), (9.34, 3.10), (9.46, 3.20), (9.46, 3.62), (9.10, 3.62), (9.02, 3.54)], x0, x1, 'graphite', IRON, caps=True)
        k.light('area', ((x0 + x1) / 2, 9.17, 3.17), (0, -1.15, -1), COOL, 330, size=x1 - x0 - .2, size_y=.16, spread=math.radians(130))
        for x in (x0 + .7, x1 - .7):
            k.cyl((x, 9.4, 3.42), (x, 11, 3.42), .03, 'alloy', DARK_ALLOY, n=8, caps=(False, False))


def cab(k):
    """Where the sleds are worked from: a bay of glass in three folds that leans out over the lock."""
    y0, y1, base, out = 6.16, 8.55, 5.80, 1.55
    plan = lambda d, e=0.0: [(8.25 - e, WALL_Z), (9.55 - e * .4, WALL_Z + d), (12.65 + e * .4, WALL_Z + d), (13.95 + e, WALL_Z)]
    def strip(d0, ya, d1, yb, fin, col, e0=0.0, e1=0.0):
        p, q = plan(d0, e0), plan(d1, e1)
        k.mesh([(x, ya, z) for x, z in p] + [(x, yb, z) for x, z in q], [(j, j + 1, 5 + j, 4 + j) for j in range(3)], fin, col)
    lean = .34
    strip(.80, base - .05, out, base + .22, 'graphite', CAST, -.3)
    strip(out, base + .22, out + .03, y0 - .04, 'graphite', IRON)
    strip(out + .03, y0 - .04, out - .03, y0, 'graphite', EDGE)
    strip(out - .05, y0, out + lean - .05, y1, 'glass', (.02, .03, .035))
    strip(out + lean - .02, y1, out + lean + .05, y1 + .04, 'graphite', EDGE)
    strip(out + lean + .05, y1 + .04, out + lean + .02, y1 + .42, 'graphite', IRON)
    strip(out + lean + .02, y1 + .42, .5, y1 + .72, 'graphite', GRAPHITE, 0, -.3)
    p, q = plan(out - .03), plan(out + lean - .03)
    for (x0, z0), (x1, z1) in zip(p[1:3], q[1:3]):                        # the two corner posts
        k.mesh([(x0 - .05, y0, z0), (x0 + .05, y0, z0), (x1 + .05, y1, z1), (x1 - .05, y1, z1), (x0 - .05, y0, z0 - .09), (x0 + .05, y0, z0 - .09), (x1 + .05, y1, z1 - .09), (x1 - .05, y1, z1 - .09)],
               [(0, 1, 2, 3), (4, 0, 3, 7), (1, 5, 6, 2), (5, 4, 7, 6)], 'graphite', IRON)
    # what the wall is made of round it
    for a, b in ((7.94, 8.20), (14.0, 14.26)):
        k.plate(rect(a, 5.84, b, 9.2), WALL_Z - .02, .2, 'shell', PANEL, .012)
    k.sheet(rect(7.9, 9.16, 14.3, 11), WALL_Z - .22, 'graphite', INK)
    # the room: pale walls, a desk along the glass with its displays, a light in the ceiling
    back = -1.9
    k.box((8.25, y0 - .3, back), (13.95, y1, back + .01), 'shell', PALE, only=['+z'])
    for x, side in ((8.25, '+x'), (13.95, '-x')):
        k.box((x, y0 - .3, back), (x + .001, y1, WALL_Z), 'shell', PANEL, only=[side])
    for y, side, col in ((y0 - .3, '+y', GRAPHITE), (y1, '-y', IRON)):
        k.poly([(8.25, y, back), (13.95, y, back), *[(x, y, z) for x, z in reversed(plan(out + (lean if y > 7 else 0) - .06))]][::-1 if side == '+y' else 1], 'graphite', col)
    with k.frame((0, y1 - .004, -.35), (1, 0, 0), (0, 0, 1)):
        k.channel_light(9.1, -.09, 13.1, .09, 0, WARM, 620, depth=.012, gain=.85)
    bar(k, 9.7, 12.5, y0 - .3, y0 + .18, WALL_Z + .55, WALL_Z + 1.15, 'shell', SLATE, .03)
    for x in (10.2, 11.1, 12.0):
        with k.pitched(x, y0 + .20, WALL_Z + .95, 20):
            k.plate(rounded(-.38, 0, .38, .46, .02), 0, .03, 'gloss', INK, .005)
    for x, w in ((9.3, .9), (11.1, 1.9), (12.95, .9)):
        k.plate(rounded(x - w / 2, 6.75, x + w / 2, 7.85, .03), back + .05, .04, 'gloss', INK, .006)
        for j in range(3):
            k.sheet(rect(x - w / 2 + .10, 7.60 - .22 * j, x - w / 2 + .10 + w * (.62, .38, .5)[j], 7.63 - .22 * j), back + .0515, 'signal', tuple(v * .30 for v in (ICE, GREY, GREEN)[j]))
    for x in (10.55, 11.75):                                                # two seats, seen from the front
        bar(k, x - .24, x + .24, y0 + .10, y0 + .80, -.52, -.40, 'graphite', GRAPHITE, .05)


def over(k):
    """Under the ceiling the mains cross from side to side, in front of the dark."""
    k.sheet(rect(-17.3, 9.2, 17.3, 11), -.2, 'graphite', GRAPHITE)
    a = MOUTH[0] + 1.96
    h = MOUTH[1] + 1.96
    k.sheet(rect(-a - .4, h - 1.5, a + .4, 11), WALL_Z - .1, 'graphite', INK)
    k.plate(rect(-6.60, h + .04, 6.60, 9.2), .92, .9, 'graphite', IRON, .03)
    for y, z, r, col in ((9.62, .55, .30, ALLOY), (10.18, .62, .22, DARK_ALLOY), (10.60, .50, .14, ALLOY)):
        k.cyl((-17.3, y, z), (17.3, y, z), r, 'alloy', tuple(v * .8 for v in col), n=20, caps=(False, False))
        for x in (-11.2, -3.7, 3.7, 11.2):
            k.cyl((x - .07, y, z), (x + .07, y, z), r + .045, 'graphite', IRON, n=20)
