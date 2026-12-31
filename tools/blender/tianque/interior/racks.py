"""Storage wall on either side of the stores: deep bays between structural
fins, three shelves, each lit from a slot in the shelf above it."""
from forge import *
import freight

PITCH, HALF = 6.28, 3.14
DEEP = 3.55                                  # how far the fins stand out
SHELVES = (.46, 3.04, 5.62, 8.20)            # their upper faces
FIN = .19


def build(k):
    with k.into('Stores'):
        for s in (-1, 1):
            with k.frame((s * 17.14, -22, 0), (0, 0, s), (0, 1, 0)):
                for i in range(4):
                    with k.at((-192 - PITCH * i) * s):
                        bay(k, i, s)
                for i in range(5):
                    with k.at((-192 + HALF - PITCH * i) * s):
                        fin(k)
                ends(k, s)


def fin(k):
    f, t = FIN, DEEP
    k.cbox((-f, 0, .0), (f, 9.1, t - .10), 'graphite', IRON, .03, skip=('-y', '-z'))
    # front casting: a stepped foot, a long inlay, a collar at each shelf
    k.plate([(-f - .05, 0), (f + .05, 0), (f + .05, 1.10), (f, 1.18), (f, 9.1), (-f, 9.1), (-f, 1.18), (-f - .05, 1.10)], t, .14, 'graphite', IRON_PALE, .022)
    k.plate(cut(-f + .09, 1.42, f - .09, 8.0, .05), t + .012, .02, 'graphite', IRON, .008)
    k.plate(cut(-f - .02, .10, f + .02, .92, .05), t + .035, .045, 'graphite', IRON, .016)
    for y in SHELVES[1:]:
        k.cbox((-f - .03, y - .30, t - .16), (f + .03, y + .02, t + .04), 'graphite', IRON_PALE, .02)


def bay(k, i, s):
    a = HALF - FIN
    # back: pressed fields in the dark
    for y0, y1 in zip((0,) + SHELVES, SHELVES + (11,)):
        k.sheet(rect(-a, y0, a, y1), .10, 'graphite', INK)
    for y in SHELVES[:3]:
        for j in range(3):
            w = 2 * a / 3
            k.plate(cut(-a + w * j + .06, y + .12, -a + w * (j + 1) - .06, y + 2.18, .12), .16, .05, 'graphite', IRON, .015)
    for j, y in enumerate(SHELVES):
        shelf(k, a, y, j, i, s)
    head(k, a, i, s)
    for level, row in enumerate(STOCK[s][i]):
        with k.at(0, SHELVES[level] + .002, DEEP - .32):
            load(k, row, i * 5 + level * 3 + (7 if s > 0 else 0))


def shelf(k, a, y, j, i, s):
    t = DEEP - .10
    bottom = 0 if j == 0 else y - .26
    k.prism_x([(y, .1), (y, t - .02), (y - .02, t), (bottom + .07, t), (bottom, t - .09), (bottom, .1)], -a, a, 'graphite', IRON)
    # two rails take the castings of the cases
    for z in (.75, t - .42):
        k.box((-a, y, z - .06), (a, y + .012, z + .06), 'alloy', DARK_ALLOY, only=['+y', '+z', '-z'])
    k.plate(cut(-a + .3, bottom + .09, a - .3, y - .04, .03), t + .012, .02, 'graphite', IRON_PALE, .006)
    if j < 3:
        k.text(f"{'AB'[s > 0]}{i + 1} - {j + 1}", .085, 'print', WHITE, font='latin', align='l', x=-a + .42, y=y - .165, z=t + .012)
    for q in range(3):
        x = a - .55 - .11 * q
        k.sheet(rect(x, y - .13, x + .07, y - .115), t + .0126, 'signal', tuple(c * .6 for c in (GREEN if q < (i + j) % 3 + 1 else GREY)))
    if j:
        # light for the shelf below, thrown back at the faces of the load
        with k.frame((0, bottom - .002, t - .20), (1, 0, 0), (0, 0, 1)):
            k.channel_light(-a + .35, -.03, a - .35, .03, 0, SHELF, 56 if j < 3 else 62, depth=.02, gain=.55)


def head(k, a, i, s):
    y = SHELVES[3]
    t = DEEP - .10
    k.plate(rect(-a, y + .02, a, 9.1), t - .10, .3, 'graphite', IRON, .015)
    k.plate(cut(-a + .16, y + .12, a - .16, 9.0, .10), t - .05, .05, 'shell', SLATE, .014)
    k.text(f"S-{'0' if s < 0 else '1'}{i + 1}", .42, 'print', PANEL, font='light', align='l', x=-a + .42, y=y + .32, z=t - .05)
    k.sheet(rect(a - 1.9, y + .20, a - .4, y + .225), t - .049, 'lamp', tuple(c * .32 for c in COOL))


def ends(k, s):
    """Over the racks and past their ends the wall is plain and dark."""
    z0, z1 = sorted((-184 * s, -(184 + STORES_W) * s))
    k.quad((z0, 9.1, .6), (z1, 9.1, .6), (z1, 11, .6), (z0, 11, .6), 'graphite', GRAPHITE)
    k.quad((z0, 9.1, DEEP - .15), (z1, 9.1, DEEP - .15), (z1, 9.1, .6), (z0, 9.1, .6), 'graphite', IRON)
    for a, b in ((-188.86 + FIN, -184), (-(184 + STORES_W), -213.98 - FIN)):
        x0, x1 = sorted((a * s, b * s))
        k.field([rect(x0, 0, x1, 3.0), rect(x0, 3.0, x1, 6.1), rect(x0, 6.1, x1, 9.1)], DEEP - .5, .3, 'graphite', IRON, gap=.02, bevel=.012)
    # one trunk and one pipe run the length of the room
    k.cbox((z0, 9.42, .7), (z1, 10.16, 1.75), 'graphite', IRON, .05, skip=('-x', '+x'))
    n = 12
    for i in range(n):
        x = z0 + (z1 - z0) * (i + .5) / n
        k.cbox((x - .05, 9.38, .7), (x + .05, 10.20, 1.80), 'graphite', IRON_PALE, .012, skip=('-z',))
    k.cyl((z0, 10.42, 2.2), (z1, 10.42, 2.2), .13, 'alloy', DARK_ALLOY, n=16, caps=(False, False))


def load(k, row, seed):
    """`row` lists (kind, x, width) from the left."""
    for j, (kind, x, w) in enumerate(row):
        q = seed + j * 2
        with k.at(x, 0, -.05 * (q % 3)):
            if kind in 'cC':
                h = 1.95 if kind == 'C' else 1.42
                freight.case(k, w, h, 2.5, RUST if q % 11 == 4 else (SLATE, PANEL, TEAL, SLATE, SAND, TEAL, PANEL)[q % 7], q)
            elif kind == 'b':
                freight.cylinders(k, w, 1.85, .95, q)
            else:
                freight.trays(k, w, 2.4, 2 + q % 3, q)


c3 = [('C', -1.93, 1.84), ('c', 0, 1.84), ('C', 1.93, 1.84)]
long_ = [('C', -1.0, 3.7), ('c', 1.94, 1.84)]
mix = [('t', -1.5, 2.7), ('C', 1.55, 2.6)]
tray = [('t', -1.48, 2.7), ('t', 1.48, 2.7)]
gas = [('b', -1.4, 2.8), ('c', 1.62, 2.2)]
gap = [('C', -1.93, 1.84), ('c', 1.93, 1.84)]
few = [('c', 1.6, 2.2)]
STOCK = {
    -1: [[long_, gas, c3], [mix, gap, few], [c3, tray, long_], [gap, long_, mix]],
    1: [[tray, c3, few], [long_, mix, gap], [gas, few, c3], [c3, long_, tray]],
}
