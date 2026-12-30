"""Drone room next to the outer door: inspection drones in their lit docks,
one on the bench, the shutter of the bay half down."""
from bay_cargo import carrier, shutter
from bay_parts import *
from bay_shop import REAR, bench_short, canopy


def build(k, w, h, seed=2, mirror=False):
    H = h - SILL
    with k.at(mirror='x' if mirror else None):
        floor(k, w, 5, DECK, ramps=[(.6, 3.4)])
        skirting(k, -w, w)
        wall(k, -w, w, [.12, 2.72, 3.62, H], [(2, 3), (1,), (3, 2)], [[SLATE], [SLATE], [SLATE]])
        lining(k, w)
        shutter(k, w, 4.55, H)
        light_bar(k, -w + 1.2, w - 1.2, 5.70, -1.35, 620, H, up=.25)
        docks(k, -1.05, w - .42)
        canopy(k, -w + .42, -1.35, seed, 'DRONES', shelves=False)
        bench_short(k, -w + .48, -1.41, seed, tools=1)
        top_store(k, -w + .42, -1.35)
        carrier(k, 2.0, -1.45, -.30)
        with k.at(2.0, .36, -1.45, ry=-.30):
            pad(k)
            with k.at(0, .11, 0, ry=.25, scale=1.28):
                drone(k, lit=True)


def drone(k, lit=False, blades=True):
    """Inspection drone: flat body, four ducted fans, a camera ball in front."""
    with k.lying(0, .13):
        o = cut(-.17, -.30, .17, .30, .09)
        k.plate(o, .045, .10, 'shell', PALE, .022)
        k.plate(offset(o, .07), .052, .007, 'gloss', INK, .003)
        k.sheet(rect(-.05, -.20, .05, -.19), .0535, 'signal', dim(ICE, .9 if lit else .4))
    k.box((-.14, .075, -.26), (.14, .085, .26), 'graphite', GRAPHITE, only=['-y', '+z', '+x', '-x'])
    for a in (-1, 1):
        for b in (-1, 1):
            x, z, R = a * .37, b * .27, .215
            k.lathe((x, .09, z), (0, 1, 0), [(R - .020, 0), (R, .012), (R, .075), (R - .014, .088), (R - .026, .075), (R - .024, 0)], 'shell', SLATE, n=20)
            k.lathe((x, .10, z), (0, 1, 0), [(.040, 0), (.040, .040), (.026, .052), (0, .054)], 'graphite', GRAPHITE, n=12)
            for i in range(3):
                t = TAU * i / 3 + a * .4 + b
                c, s = math.cos(t), math.sin(t)
                k.rhs((x + .03 * c, .112, z + .03 * s), (x + (R - .02) * c, .112, z + (R - .02) * s), .010, .012, 'graphite', GRAPHITE, caps=(False, False))
                t += .5
                c, s = math.cos(t), math.sin(t)
                p = [(x + .035 * c - .014 * s, .142, z + .035 * s + .014 * c), (x + .035 * c + .014 * s, .132, z + .035 * s - .014 * c), (x + (R - .03) * c + .018 * s, .134, z + (R - .03) * s - .018 * c), (x + (R - .03) * c - .012 * s, .139, z + (R - .03) * s + .012 * c)]
                k.mesh(p, [(0, 1, 2, 3), (3, 2, 1, 0)], 'soft', INK)
        # skids
        k.tube([(a * .17, .075, -.16), (a * .24, .010, -.18), (a * .24, .010, .18), (a * .17, .075, .16)], .010, 'alloy', DARK_ALLOY, n=6, bend=.03, steps=1, caps=(False, False))
    # sensor
    k.box((-.05, .06, .27), (.05, .13, .335), 'graphite', GRAPHITE, skip=('-z',))
    k.sphere((0, .072, .355), .062, 'gloss', INK, n=14, m=7)
    k.lathe((0, .072, .400), (0, 0, 1), [(.032, 0), (.034, .018), (.024, .020), (.022, .008)], 'steel', ALLOY, n=12)


def pad(k):
    k.cbox((-.58, .012, -.48), (.58, .105, .48), 'graphite', IRON, .012, skip=('-y',))
    with k.lying(0, .105):
        k.band(circle(0, 0, .40, 24), circle(0, 0, .385, 24), .0015, .0015, 'signal', dim(ICE, .8))


def docks(k, x0, x1):
    """Two rows of three docks: lit cells with a landing plate that slides
    out, doors of the batteries under them."""
    n, m = 3, 2
    z0, z1 = REAR, REAR + 1.30
    p = (x1 - x0) / n
    ys = (.98, 2.42, 3.86)
    # frame
    k.plate(rect(x0, .10, x1, ys[2] + .42), z1, .10, 'shell', PANEL, .010, [cut(x0 + i * p + .09, ys[j] + .06, x0 + (i + 1) * p - .09, ys[j + 1] - .10, .06) for i in range(n) for j in range(m)] + [rect(x0 + i * p + .09, .17, x0 + (i + 1) * p - .09, .90) for i in range(n)])
    for x, s in ((x0, -1), (x1, 1)):
        k.face([(x, 0, z0), (x, 0, z1 - .1), (x, ys[2] + .42, z1 - .1), (x, ys[2] + .42, z0)], (s, 0, 0), 'shell', PANEL)
    k.quad((x0, ys[2] + .42, z1 - .1), (x1, ys[2] + .42, z1 - .1), (x1, ys[2] + .42, z0), (x0, ys[2] + .42, z0), 'shell', PANEL)
    k.box((x0 + .02, 0, z0), (x1 - .02, .10, z1 - .10), 'graphite', INK, only=['+z', '-x', '+x'])
    text(k, 'DOCK', .20, SLATE, x0 + .14, ys[2] + .10, z1)
    k.sheet(rect(x0 + 1.0, ys[2] + .165, x1 - .14, ys[2] + .180), z1 + .0012, 'signal', dim(ICE, .7))
    for i in range(n):
        a, b = x0 + i * p + .09, x0 + (i + 1) * p - .09
        c = (a + b) / 2
        # battery drawer
        k.plate(rect(a + .006, .176, b - .006, .894), z1 - .012, .03, 'shell', SLATE, .004)
        k.sheet(rect(a, .17, b, .90), z1 - .045, 'graphite', INK)
        louvre(k, a + .12, .26, b - .12, .46, z1 - .008, pitch=.040, depth=.012, blade=.003)
        grip(k, c - .16, c + .16, .72, z1 - .012, .034, .008)
        for q in range(4):
            k.sheet(rect(a + .14 + q * .06, .81, a + .18 + q * .06, .825), z1 - .0105, 'signal', dim(GREEN if q < 3 + (i % 2) else AMBER, .7))
        for j in range(m):
            y0, y1 = ys[j] + .06, ys[j + 1] - .10
            o = cut(a, y0, b, y1, .06)
            sunk(k, o, z1 - .006, 1.12, 'shell', (.075, .078, .082), ('graphite', GRAPHITE))
            with below(k, y1 - .005, z1 - .16):
                k.sheet(rect(a + .12, -.03, b - .12, .03), 0, 'lamp', dim(DAY, .8))
                k.light('area', (c, 0, .012), (0, -.25, 1), DAY, 34, size=b - a - .26, size_y=.06, spread=math.radians(168))
            gone = (i, j) in ((1, 0),)
            out = .34 if gone else 0
            # landing plate on slides
            k.cbox((a + .10, y0 + .07, z1 - 1.0 + out), (b - .10, y0 + .13, z1 - .06 + out), 'graphite', IRON, .008)
            for s in (-1, 1):
                q = c + s * ((b - a) / 2 - .06)
                k.box((q - .02, y0 + .075, z1 - 1.1), (q + .02, y0 + .115, z1 - .08 + out), 'steel', ALLOY, skip=('-z',))
            with k.lying(0, y0 + .13):
                k.band(circle(c, -(z1 - .53 + out), .38, 24), circle(c, -(z1 - .53 + out), .365, 24), .0015, .0015, 'signal', dim(ICE if not gone else AMBER, .8))
            if not gone:
                with k.at(c, y0 + .131, z1 - .53, ry=(-.18, .1, .22)[i] * (1 if j else -1), scale=1.28):
                    drone(k)
            k.sheet(rect(c - .10, y0 - .10, c + .10, y0 - .085), z1 + .0012, 'signal', dim(AMBER if gone else GREEN, .8))
    k.block('docks', (x0, z0), (x1, z1), ys[2] + .4)


def top_store(k, x0, x1):
    """Transport cases for the drones on the canopy."""
    y = 3.08
    for i in range(3):
        c = x0 + .82 + i * 1.52
        crate(k, c, y, REAR + .56, 1.36, .56, .92, (SLATE, GRAPHITE, SLATE)[i])
        if i != 1:
            crate(k, c + .03, y + .562, REAR + .56, 1.36, .56, .92, (GRAPHITE, SLATE, IRON)[i], .02)
