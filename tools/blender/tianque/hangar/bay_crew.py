"""Crew passages: pressure door, suit lockers, stairs to the crew deck; and
the changing room with a suit on its donning stand."""
from bay_parts import *

REAR = BACK + .05
DECK2 = 3.20                     # walkway over the lockers
EDGE = -3.22                     # its front edge
UNIT = .94                       # breadth of a locker


def build(k, w, h, seed=0, mirror=False):
    H = h - SILL
    with k.at(mirror='x' if mirror else None):
        if seed == 0:
            floor(k, w, 5, DECK_PALE, rows=(1.55, 3.05), ramps=[(-1.5, .7)])
            skirting(k, -w, w)
            wall(k, -w, w, [.12, DECK2 - .18], [(4.86, 2.30, 5.66)], [[SLATE]])
            wall(k, -w, w, [DECK2, 4.05, 5.75, H], [(1,), (1,), (1,)], [[SLATE], [SLATE], [SLATE]])
            lining(k, w)
            deck2(k, w, H)
            stairs(k, -1.62, -5.10, -3.16, -2.12)
            pressure_door(k, -.40, 'CREW')
            for i in range(5):
                locker(k, 1.10 + (i + .5) * UNIT, i, open=i == 1, empty=i == 3)
            bench(k, 3.45, -2.72, 3.1)
            kit_shelf(k, -4.55)
            light_bar(k, -w + 1.2, -.4, 6.35, -1.25, 420, H, up=.3)
            light_bar(k, .4, w - 1.2, 6.35, -1.25, 420, H, up=.3)
            k.block('lockers', (1.05, REAR), (1.1 + 5 * UNIT, REAR + .8), 2.6)
        else:
            floor(k, w, 5, DECK_PALE, rows=(1.55, 3.05), ramps=[(1.9, 4.1)])
            skirting(k, -w, w)
            wall(k, -w, w, [.12, 3.36], [(4.2, 4.0, 2.5, 2.12)], [[SLATE]])
            wall(k, -w, w, [3.36, 5.1, H], [(2, 3, 2), (3, 2, 2)], [[SLATE], [SLATE]])
            lining(k, w)
            soffit(k, w, H)
            pressure_door(k, 3.05, 'SUIT ROOM')
            helmets(k, -.60)
            for i in range(4):
                locker(k, -w + .35 + (i + .5) * UNIT, i + 5, open=i == 3)
            k.block('lockers', (-w + .3, REAR), (-w + .35 + 4 * UNIT, REAR + .8), 2.6)
            stand(k, .30, -2.05)
            trolley(k, -1.15, -2.0, .35, seed=4, load=True)
            bench(k, -4.25, -2.35, 3.0)
            packs(k, w)
            ladder(k, 5.45, H)
            light_bar(k, -w + 1.2, -.4, 6.45, -.95, 420, H, up=.3)
            light_bar(k, .4, w - 1.2, 6.45, -.95, 420, H, up=.3)


# ---- body of a suit

def loft(k, rings, fin, col, n=14, caps=(False, False)):
    """Skin over level ellipses (x, y, z, half breadth, half depth)."""
    t = np.arange(n) * TAU / n
    pts = [(x + a * math.sin(q), y, z + b * math.cos(q)) for x, y, z, a, b in rings for q in t]
    m = len(rings)
    up = rings[-1][1] > rings[0][1]
    f = []
    for i in range(m - 1):
        for j in range(n):
            q = (i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j)
            f.append(q if up else q[::-1])
    cols = [c for c in (col if isinstance(col, list) else [col] * (m - 1)) for _ in range(n)]
    for on, i in zip(caps, (0, m - 1)):
        if on:
            q = tuple(range(i * n, i * n + n))
            f.append(q if (i > 0) == up else q[::-1])
            cols.append(cols[0] if i == 0 else cols[-1])
    k.mesh(pts, f, fin, cols)


def helmet(k, x, y, z, turn=0.0, s=1.0):
    """Shell with a dark visor, a ring at the neck, two lamps."""
    with k.at(x, y, z, ry=turn, scale=s):
        k.lathe((0, 0, 0), (0, 1, 0), [(.128, 0), (.128, .028), (.118, .030)], 'steel', ALLOY, n=16)
        ring = [(0, .030, 0, .118, .118), (0, .075, .006, .146, .150), (0, .150, .010, .160, .168), (0, .225, .006, .150, .158), (0, .285, -.004, .112, .118), (0, .312, -.012, .050, .052)]
        loft(k, ring, 'shell', PALE, 16, (False, True))
        # visor: a patch of the same shape, a little outside of it
        q = np.linspace(-1.12, 1.12, 9)
        rows = [(.085, .006, .1500, .1545), (.140, .010, .1625, .1700), (.200, .009, .1590, .1665), (.246, .003, .1420, .1490)]
        pts = [(1.02 * a * math.sin(t), v, d + 1.03 * b * math.cos(t)) for v, d, a, b in rows for t in q]
        k.mesh(pts, [(i * 9 + j, i * 9 + j + 1, (i + 1) * 9 + j + 1, (i + 1) * 9 + j) for i in range(3) for j in range(8)], 'gloss', INK)
        for a in (-1, 1):
            k.cbox((a * .160 - .018, .15, -.03), (a * .160 + .018, .215, .05), 'graphite', SLATE, .006)
            k.sheet(rect(a * .160 - .011, .165, a * .160 + .011, .200), .0512, 'signal', dim(DAY, .5))


def suit(k, tone=PALE, trim=SLATE, head=False, n=14):
    """Pressure suit hanging straight, feet at y = 0, height 1.62 to the neck."""
    k_ = lambda *a: loft(k, list(a), 'soft', [tone] * (len(a) - 1), n)
    # trunk
    k_((0, .80, 0, .120, .096), (0, .85, 0, .160, .112), (0, .93, 0, .166, .118), (0, 1.00, 0, .146, .108))
    loft(k, [(0, 1.00, 0, .154, .116), (0, 1.030, 0, .154, .116)], 'steel', DARK_ALLOY, n)
    loft(k, [(0, 1.030, 0, .148, .110), (0, 1.14, .002, .164, .120), (0, 1.28, .006, .196, .136), (0, 1.385, .002, .222, .130), (0, 1.450, -.004, .206, .116), (0, 1.495, -.004, .150, .112), (0, 1.53, 0, .122, .118)], 'shell', tone, n)
    loft(k, [(0, 1.527, 0, .128, .128), (0, 1.555, 0, .128, .128), (0, 1.555, 0, .112, .112), (0, 1.53, 0, .106, .106)], 'steel', [ALLOY, ALLOY, INK], n)
    # chest unit with its two hoses, pack on the back
    k.cbox((-.100, 1.19, .115), (.100, 1.32, .172), 'shell', trim, .010, skip=('-z',))
    k.sheet(rect(-.078, 1.250, .030, 1.302), .1732, 'gloss', INK)
    k.sheet(rect(-.070, 1.282, .006, 1.289), .1744, 'signal', dim(ICE, .5))
    for a in (.060, .090):
        k.cyl((a - .004, 1.276, .172), (a - .004, 1.276, .184), .010, 'steel', ALLOY, n=8)
    k.cbox((-.165, 1.00, -.235), (.165, 1.47, -.095), 'shell', trim, .026)
    for a in (-1, 1):
        k.tube(spline([(a * .07, 1.20, .155), (a * .11, 1.13, .160), (a * .165, 1.13, .09), (a * .180, 1.17, -.01), (a * .15, 1.19, -.11)], 3 if head else 2), .011, 'seal', RUBBER, n=8, caps=(False, False))
        # arm: bearing, sleeve in folds, cuff, glove
        loft(k, [(a * .196, 1.456, -.004, .026, .054), (a * .222, 1.446, -.004, .052, .074), (a * .244, 1.410, -.002, .068, .082), (a * .257, 1.360, 0, .071, .082), (a * .264, 1.310, 0, .066, .076)], 'shell', trim, 14)
        loft(k, [(a * .264, 1.320, 0, .060, .070), (a * .272, 1.24, .002, .060, .068), (a * .278, 1.19, .006, .052, .060), (a * .283, 1.15, .010, .060, .067), (a * .287, 1.11, .016, .052, .058), (a * .292, 1.02, .028, .055, .060), (a * .295, .95, .040, .044, .047)], 'soft', tone, 12)
        loft(k, [(a * .295, .955, .040, .050, .053), (a * .295, .925, .044, .050, .053)], 'steel', ALLOY, 12)
        loft(k, [(a * .295, .925, .045, .040, .044), (a * .293, .865, .055, .038, .054), (a * .289, .81, .068, .031, .052), (a * .284, .765, .080, .022, .034)], 'soft', trim, 12, (False, True))
        # leg
        loft(k, [(a * .080, .885, 0, .084, .104), (a * .092, .76, 0, .088, .100), (a * .100, .64, .004, .074, .084), (a * .103, .58, .008, .078, .088), (a * .105, .50, .008, .062, .070), (a * .108, .37, -.004, .068, .078), (a * .110, .26, -.004, .056, .062)], 'soft', tone, 12)
        # knee guard
        k.cbox((a * .103 - .050, .49, .055), (a * .103 + .050, .61, .100), 'shell', trim, .016, skip=('-z',))
        loft(k, [(a * .110, .27, -.004, .064, .070), (a * .110, .245, -.004, .064, .070)], 'steel', DARK_ALLOY, 12)
        loft(k, [(a * .110, .245, -.002, .058, .066), (a * .110, .10, .008, .054, .082), (a * .110, .055, .036, .052, .124), (a * .110, .025, .038, .055, .130)], 'soft', trim, 12)
        loft(k, [(a * .110, .025, .038, .058, .134), (a * .110, 0, .038, .058, .134)], 'seal', RUBBER, 12)
    if head:
        helmet(k, 0, 1.532, 0)


# ---- lockers

def locker(k, x, i, open=False, empty=False):
    """Suit locker: lit inside, helmet on the shelf, glass door."""
    y0, y1, d = .10, 2.44, .72
    z = REAR + d
    a, b = -UNIT / 2, UNIT / 2
    with k.at(x, 0, 0):
        k.box((a, 0, REAR), (b, y0, z - .05), 'graphite', INK, only=['+z'])
        # carcass, open to the front
        k.sheet(rect(a + .03, y0, b - .03, y1), REAR + .02, 'shell', PALE)
        for q, s in ((a, 1), (b, -1)):
            k.face([(q + s * .03, y0, REAR), (q + s * .03, y0, z), (q + s * .03, y1, z), (q + s * .03, y1, REAR)], (s, 0, 0), 'shell', PALE)
            k.box((min(q, q + s * .03), y0, z - .03), (max(q, q + s * .03), y1, z), 'shell', SLATE, only=['+z'])
            k.face([(q, 0, REAR), (q, 0, z), (q, y1 + .10, z), (q, y1 + .10, REAR)], (-s, 0, 0), 'shell', SLATE)
        k.quad((a, y0, z), (b, y0, z), (b, y0, REAR), (a, y0, REAR), 'graphite', GRAPHITE)
        k.prism_x([(y1, REAR), (y1, z - .03), (y1, z), (y1 + .09, z), (y1 + .10, z - .01), (y1 + .10, REAR)], a, b, 'shell', SLATE, caps=False)
        # lamp behind the front edge
        with below(k, y1 - .001, z - .09):
            k.sheet(rect(a + .08, -.022, b - .08, .022), .001, 'lamp', dim(DAY, .8))
            k.light('area', (0, 0, .012), (0, -.42, 1), DAY, 26, size=UNIT - .2, size_y=.05, spread=math.radians(165))
        # shelf with the helmet, rail with the yoke
        sh = 2.02
        k.prism_x([(sh, REAR + .02), (sh, z - .16), (sh + .020, z - .16), (sh + .020, REAR + .02)], a + .03, b - .03, 'alloy', ALLOY, caps=False)
        if not empty:
            helmet(k, 0, sh + .020, REAR + .30, turn=(-.3, .25, 0, .4, -.15)[i % 5])
            k.cyl((0, 1.86, REAR + .02), (0, 1.86, REAR + .42), .014, 'steel', ALLOY, n=8)
            k.box((-.20, 1.80, REAR + .295), (.20, 1.835, REAR + .325), 'steel', DARK_ALLOY)
            k.box((-.016, 1.835, REAR + .295), (.016, 1.875, REAR + .325), 'steel', DARK_ALLOY)
            with k.at(0, .235, REAR + .31):
                suit(k, (PALE, (.33, .335, .34), PALE)[i % 3], (SLATE, GRAPHITE, IRON)[i % 3])
        else:
            for q in (.55, 1.10):
                k.prism_x([(q, REAR + .02), (q, z - .20), (q + .020, z - .20), (q + .020, REAR + .02)], a + .03, b - .03, 'alloy', ALLOY, caps=False)
            case(k, .02, .57, REAR + .28, .56, .26, .34, SLATE)
            case(k, -.04, y0 + .002, REAR + .28, .62, .30, .36, PANEL)
            for j in range(3):
                k.lathe((-.24 + j * .22, 1.12, REAR + .26), (0, 1, 0), [(.075, 0), (.080, .01), (.080, .30), (.05, .36), (.025, .37), (.025, .42), (0, .425)], 'shell', PANEL, n=14, cols=[GRAPHITE, PANEL, PANEL, ALLOY, ALLOY, ALLOY])
        # door: frame, glass, handle; it swings to the left
        with k.at(a + .02, 0, z + .004, ry=-1.35 if open else 0):
            W, f = UNIT - .04, .055
            o, hole = rect(.003, y0 + .01, W - .003, y1 + .08), rounded(f, y0 + .09, W - f, y1 - .02, .05, 3)
            k.plate(o, .034, .030, 'shell', PANEL, .004, [hole])
            if open:
                with k.at(x=W, ry=math.pi):
                    k.sheet(o, -.004, 'shell', PANEL, [hole])
            k.sheet(offset(hole, -.004), .016, 'glass', (.02, .03, .035))
            grip_y(k, W - .028, .98, 1.24, .034, .034, .007)
            k.sheet(rect(W / 2 - .10, y1 + .025, W / 2 + .10, y1 + .040), .0352, 'signal', dim(AMBER if empty or open else GREEN, .6))
        text(k, '%02d' % (i + 1), .055, SLATE, a + .075, y1 + .012, z + .0382)


# ---- pressure door

def pressure_door(k, x, name, z=None):
    """Door for people in a bulkhead: heavy ring frame, leaf with a window,
    dogs, lever, panel at its side."""
    z = REAR if z is None else z
    with k.at(x, 0, z):
        outer, inner = cut(-.86, .0, .86, 2.62, .24), rounded(-.52, .16, .52, 2.28, .17, 5)
        k.plate(outer, .16, .16, 'graphite', IRON, .022, [inner])
        k.band(offset(inner, -.10), offset(inner, -.045), .162, .178, 'shell', PANEL)
        k.band(offset(inner, -.045), offset(inner, -.004), .178, .162, 'shell', PANEL)
        # leaf
        k.plate(offset(inner, .006), .085, .05, 'shell', PALE, .012, edge=('seal', RUBBER))
        win = rounded(-.17, 1.42, .17, 1.92, .08, 5)
        k.plate(offset(win, -.055), .108, .022, 'alloy', ALLOY, .006, [win])
        k.sheet(win, .088, 'lamp', dim(DAY, .32))
        for q in (-.055, .055):
            k.sheet(rect(q - .004, 1.42, q + .004, 1.92), .0895, 'graphite', GRAPHITE)
        k.light('area', (0, 1.67, .12), (0, 0, 1), DAY, 5, size=.30, size_y=.45)
        k.plate(cut(-.36, .34, .36, 1.24, .06), .097, .012, 'shell', PANEL, .008)
        # lever in its dish
        k.lathe((.33, 1.30, .085), (0, 0, 1), [(.085, 0), (.085, .014), (.060, .018), (.030, .020), (.030, .055), (0, .056)], 'steel', ALLOY, n=16)
        with k.at(.33, 1.30, .135, rz=1.35):
            k.cbox((-.018, -.02, 0), (.018, .30, .022), 'alloy', DARK_ALLOY, .005)
        for y in (.62, 1.22, 1.82):
            k.cbox((-.60, y - .07, .10), (-.44, y + .07, .205), 'graphite', IRON_PALE, .012)
            k.cyl((-.52, y - .10, .19), (-.52, y + .10, .19), .026, 'steel', ALLOY, n=12)
        # lintel lamp and sign
        with below(k, 2.279, .11):
            k.sheet(rect(-.36, -.018, .36, .018), .001, 'lamp', dim(DAY, .6))
        k.sheet(rect(-.30, 2.44, .30, 2.462), .1612, 'signal', dim(GREEN, .8))
        # step
        k.box((-.60, .012, .16), (.60, .10, .46), 'graphite', IRON, only=['+z', '+x', '-x'])
        k.box((-.60, .10, .10), (.60, .115, .475), 'tread', DARK_ALLOY, only=['+y', '+z', '+x', '-x'])
        # wall station
        k.cbox((1.00, 1.12, -.01), (1.26, 1.62, .05), 'graphite', GRAPHITE, .010)
        k.sheet(cut(1.025, 1.38, 1.235, 1.595, .008), .0512, 'gloss', INK)
        with k.at(1.13, 1.488, .0512):
            ui(k, .19, .19, 'DOOR', 5)
        for i in range(3):
            k.box((1.03 + i * .070, 1.29, .05), (1.09 + i * .070, 1.35, .056), 'soft', SLATE, skip=('-z',))
        k.lathe((1.13, 1.205, .05), (0, 0, 1), [(.038, 0), (.038, .010), (.026, .012), (.026, .026), (0, .028)], 'shell', OCHRE, n=14, cols=[GRAPHITE, GRAPHITE, OCHRE, OCHRE])
        text(k, name, .17, PALE, 0, 2.70, .001, 'c')


# ---- furniture

def bench(k, x, z, L):
    """Long seat on two pedestals, shoes under it."""
    with k.at(x, 0, z):
        k.prism_x([(.43, -.20), (.43, .20), (.455, .215), (.478, .205), (.485, .18), (.485, -.18), (.478, -.205), (.455, -.215)], -L / 2, L / 2, 'soft', CLOTH, caps=True)
        k.prism_x([(.385, -.17), (.385, .17), (.43, .19), (.43, -.19)], -L / 2 + .02, L / 2 - .02, 'alloy', ALLOY, caps=True)
        for s in (-1, 1):
            q = s * (L / 2 - .42)
            k.cbox((q - .05, .012, -.14), (q + .05, .385, .14), 'graphite', IRON, .008, skip=('+y', '-y'))
            k.box((q - .12, .012, -.18), (q + .12, .028, .18), 'graphite', IRON, skip=('-y',))
        # a pair of boots left there, a folded cover on the seat
        for a in (0, .19):
            with k.at(-.30 + a, .013, .02, ry=.15 - a):
                loft(k, [(0, 0, .04, .052, .150), (0, .03, .04, .052, .150), (0, .06, .035, .048, .138), (0, .11, 0, .052, .078), (0, .27, -.015, .060, .070), (0, .275, -.015, .050, .060), (0, .20, -.015, .045, .055)], 'soft', [RUBBER, SLATE, SLATE, SLATE, ALLOY, INK], 12)
        with k.at(L * .27, .486, 0, ry=.12):
            for j, (u, v) in enumerate(((.20, .15), (.19, .145), (.185, .15))):
                k.cbox((-u, j * .034, -v), (u, j * .034 + .032, v), 'soft', (PANEL, PANEL, SLATE)[j], .010, skip=('-y',))
        k.block('bench', (-L / 2, -.21), (L / 2, .21), .49)


def kit_shelf(k, x):
    """Lockers for tools and stretchers under the stairs."""
    a, b, z = x - 1.55, x + .75, REAR + .55
    cabinet(k, a, b, 0, 1.72, REAR, z, SLATE)
    n = 3
    for i in range(n):
        p, q = a + (b - a) * i / n, a + (b - a) * (i + 1) / n
        door(k, p, q, .08, 1.10, z, PANEL, left=i % 2 == 0)
        if i != 1:
            door(k, p, q, 1.10, 1.70, z, PANEL, left=i % 2 == 0)
        else:
            sunk(k, rect(p + .02, 1.12, q - .02, 1.68), z - .004, .45, 'graphite', GRAPHITE, ('graphite', INK))
            helmet(k, (p + q) / 2, 1.122, z - .24, .3)
    k.block('cabinet', (a, REAR), (b, z), 1.8)


# ---- the upper deck

def rail(k, pts, y, posts=1.35, up=(0, 1, 0)):
    """Rail 1.1 m high along level points (x, z): posts, handrail, two wires."""
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        L = math.hypot(bx - ax, bz - az)
        n = max(1, round(L / posts))
        for i in range(n + 1):
            x, z = ax + (bx - ax) * i / n, az + (bz - az) * i / n
            k.box((x - .010, y, z - .025), (x + .010, y + 1.06, z + .025), 'graphite', IRON, skip=('-y', '+y')) if abs(bx - ax) > abs(bz - az) else k.box((x - .025, y, z - .010), (x + .025, y + 1.06, z + .010), 'graphite', IRON, skip=('-y', '+y'))
        k.cyl((ax, y + 1.08, az), (bx, y + 1.08, bz), .024, 'alloy', ALLOY, n=12)
        for v in (.36, .72):
            k.cyl((ax, y + v, az), (bx, y + v, bz), .007, 'steel', ALLOY, n=6, caps=(False, False))


def deck2(k, w, H):
    y = DECK2
    # slab: floor, fascia, underside
    k.quad((-w, y, EDGE - .10), (w, y, EDGE - .10), (w, y, REAR), (-w, y, REAR), 'deck', DECK)
    k.prism_x([(y - .26, EDGE - .10), (y - .26, EDGE - .015), (y - .24, EDGE + .005), (y + .015, EDGE + .005), (y + .035, EDGE - .010), (y + .035, EDGE - .06), (y, EDGE - .06), (y, EDGE - .10)], -w + .045, w - .045, 'shell', PANEL, caps=True)
    with below(k, y - .20, (REAR + EDGE) / 2):
        D = (EDGE - REAR) / 2
        k.sheet(rect(-w, -D, w, D), 0, 'shell', SLATE)
        for a, b in ((-5.9, -2.5), (-2.0, .85), (1.15, 5.75)):
            k.plate(rect(a, .28, b, .42), .030, .030, 'graphite', GRAPHITE, .005)
            k.sheet(rect(a + .04, .31, b - .04, .39), .0315, 'lamp', dim(DAY, .8))
            k.light('area', ((a + b) / 2, .35, .045), (0, -.25, 1), DAY, 75, size=b - a - .1, size_y=.08, spread=math.radians(165))
    # brackets on the rear wall and at the front
    for x in (.86, 5.98):
        k.cbox((x - .06, .012, EDGE - .16), (x + .06, y - .26, EDGE - .04), 'graphite', IRON, .008, skip=('+y', '-y'))
        k.box((x - .11, .012, EDGE - .21), (x + .11, .030, EDGE + .01), 'graphite', IRON, skip=('-y',))
    # landing towards the front at the head of the stairs
    k.quad((-w + .05, y, -2.12), (-5.10, y, -2.12), (-5.10, y, EDGE), (-w + .05, y, EDGE), 'deck', DECK)
    k.prism_x([(y - .20, -2.12), (y - .20, -2.05), (y + .035, -2.05), (y + .035, -2.06), (y, -2.06), (y, -2.12)], -w + .05, -5.10, 'shell', PANEL, caps=True)
    k.quad((-w + .05, y - .10, EDGE), (-5.10, y - .10, EDGE), (-5.10, y - .10, -2.12), (-w + .05, y - .10, -2.12), 'graphite', IRON)
    rail(k, [(-5.06, EDGE - .032), (w - .08, EDGE - .032)], y)
    rail(k, [(-w + .10, -2.09), (-5.10, -2.09)], y)
    # glazed crew room behind the walkway
    x0, x1, n = -2.9, 4.6, 5
    for i in range(n):
        a, b = x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n
        o = rounded(a + .07, y + .92, b - .07, y + 2.42, .10, 3)
        k.plate(offset(o, -.05), REAR + .030, .030, 'graphite', GRAPHITE, .006, [o])
        k.sheet(o, REAR + .004, 'lamp', dim((1.0, .80, .56), .060))
        # blinds let down to different heights
        drop = (1.42, .55, 1.42, .55, 1.0)[i]
        m = int(drop / .10)
        for j in range(m):
            v = y + 2.42 - .05 - j * .10
            k.sheet(rect(a + .10, v - .070, b - .10, v), REAR + .010, 'soft', (.085, .085, .085))
        k.light('area', ((a + b) / 2, y + 1.5, REAR + .06), (0, -.2, 1), (1.0, .82, .62), 14, size=1.2, size_y=1.2)
    with k.at(0, y, 0):
        pressure_door(k, -4.35, 'C DECK')


def stairs(k, xa, xb, z0, z1):
    """Straight flight from x = xa up to the left, to xb on the upper deck."""
    n = 17
    rise, going = DECK2 / n, (xa - xb) / (n - 1)
    for i in range(1, n):
        x, y = xa - going * (i - 1), rise * i
        k.box((x - going - .025, y - .036, z0 + .05), (x, y, z1 - .05), 'tread', DARK_ALLOY)
        k.box((x - .030, y + .0005, z0 + .05), (x, y + .0025, z1 - .05), 'seal', RUBBER, only=['+y'])
        k.sheet(rect(x - .028, y - .030, x, y - .006), z1 - .049, 'steel', ALLOY)
    # stringers
    s = [(xa + .10, 0), (xa + .10, .20), (xb, DECK2 + .035), (xb, DECK2 - .33), (xa - .26, 0)]
    for z in (z0, z1 - .05):
        k.prism(s, z, z + .05, 'shell', PANEL)
    # rails on both sides
    f = lambda t: (xa + (xb - xa) * t, rise + (DECK2 - rise) * t)
    for z in (z0 + .025, z1 - .025):
        for t in (0, .25, .5, .75, 1):
            x, y = f(t)
            k.box((x - .025, y - .05, z - .010), (x + .025, y + 1.03, z + .010), 'graphite', IRON, skip=('-y', '+y'))
        a, b = f(0), f(1)
        k.tube([(a[0] + .22, a[1] + .72, z), (a[0] + .22, a[1] + .95, z), (a[0], a[1] + 1.05, z), (b[0], b[1] + 1.05, z)], .024, 'alloy', ALLOY, n=12, bend=.09, steps=2)
        for v in (.36, .70):
            k.cyl((a[0], a[1] + v, z), (b[0], b[1] + v, z), .007, 'steel', ALLOY, n=6, caps=(False, False))
    # light under the handrail of the wall side, along the steps
    k.block('stairs', (xb, z0), (xa + .1, z1), 2.2)


# ---- changing room

def soffit(k, w, H):
    """Low ceiling over the working depth, services above it."""
    y, z = 3.36, -1.55
    k.prism_x([(y, REAR), (y, z - .06), (y + .03, z), (y + .62, z), (y + .66, z - .04), (y + .66, REAR)], -w + .046, w - .046, 'shell', PANEL, caps=True)
    text(k, 'CREW CHANGE', .30, SLATE, -w + .45, y + .20, z + .001)
    k.sheet(rect(1.4, y + .27, w - .45, y + .285), z + .0012, 'signal', dim(ICE, .7))
    with below(k, y - .001, -2.6):
        for a, b in ((-w + .5, -2.3), (-1.75, .65), (1.6, w - .5)):
            for q in (-.80, .55):
                k.plate(rect(a, q - .09, b, q + .09), .012, .012, 'graphite', GRAPHITE, .003)
                k.sheet(rect(a + .04, q - .055, b - .04, q + .055), .0135, 'lamp', dim(DAY, .8))
                k.light('area', ((a + b) / 2, q, .03), (0, 0, 1), DAY, 62, size=b - a - .1, size_y=.11, spread=math.radians(165))
    duct(k, -w + .05, w - .05, 5.35, -3.7, 1.0, .62, outlets=(-3.2, 0, 3.2))
    for i, r in enumerate((.07, .05, .05)):
        k.cyl((-w + .05, 4.30 + i * .17, -2.2 - i * .1), (w - .05, 4.30 + i * .17, -2.2 - i * .1), r, 'steel', (ALLOY, BRONZE, DARK_ALLOY)[i], n=12, caps=(False, False))


def helmets(k, x):
    """Lit pigeon holes with helmets over a worktop with a basin of gloves."""
    n, m, p = 4, 2, .52
    a, z = x - n * p / 2, REAR + .46
    y0 = 1.22
    o = rect(a - .06, y0 - .06, a + n * p + .06, y0 + m * p + .12)
    holes = [rounded(a + i * p + .025, y0 + j * p + .02, a + (i + 1) * p - .025, y0 + (j + 1) * p - .03, .05, 3) for j in range(m) for i in range(n)]
    k.plate(o, z, .44, 'shell', PALE, .010, holes)
    for j in range(m):
        for i in range(n):
            q = holes[j * n + i]
            sunk(k, q, z - .004, .42, 'shell', PANEL, ('shell', SLATE))
            c = a + (i + .5) * p
            top = max(v for _, v in q)
            with below(k, top - .005, z - .05):
                k.sheet(rect(c - .17, -.012, c + .17, .012), 0, 'lamp', dim(DAY, .7))
                k.light('area', (c, 0, .012), (0, -.6, 1), DAY, 3.2, size=.34, size_y=.03, spread=math.radians(170))
            if (i, j) != (2, 1):
                helmet(k, c, min(v for _, v in q) + .005, z - .21, (-.35, .1, .3, -.1, .2, -.25, 0, .3)[j * n + i])
    # worktop and drawers under it
    top_plate(k, a - .06, a + n * p + .06, .95, REAR, z + .16)
    cabinet(k, a - .02, a + n * p + .02, 0, .91, REAR, z + .08, SLATE)
    for i in range(2):
        p0 = a + i * n * p / 2
        drawers(k, p0, p0 + n * p / 2, .08, (.28, .28, .24), z + .08, PANEL)
    tablet(k, a + .45, .95, z - .08, .3)
    k.block('worktop', (a - .06, REAR), (a + n * p + .06, z + .16), 1.0)


def stand(k, x, z):
    """Donning stand: a suit held upright at the pack, open to all sides."""
    with k.at(x, 0, z, ry=.38):
        o = [(.62 * math.cos(t), .62 * math.sin(t)) for t in np.arange(8) * TAU / 8 + TAU / 16]
        with k.lying(0, .012):
            k.plate(o, .075, .075, 'graphite', IRON, .015)
            k.plate(offset(o, .09), .079, .004, 'seal', RUBBER, .001)
        for s in (-1, 1):
            k.cbox((s * .30 - .035, .08, -.47), (s * .30 + .035, 2.16, -.38), 'shell', PANEL, .008, skip=('-y',))
            k.box((min(s * .30, s * .17), 1.16, -.405), (max(s * .30, s * .17), 1.24, -.33), 'steel', DARK_ALLOY)
            k.box((min(s * .30, s * .17), 1.36, -.405), (max(s * .30, s * .17), 1.44, -.33), 'steel', DARK_ALLOY)
        k.cbox((-.37, 2.16, -.48), (.37, 2.26, -.10), 'shell', PANEL, .012)
        with below(k, 2.159, -.24):
            k.sheet(rect(-.30, -.04, .30, .04), .001, 'lamp', dim(DAY, .8))
            k.light('area', (0, 0, .015), (0, .55, 1), DAY, 24, size=.6, size_y=.08, spread=math.radians(160))
        # hoses from the post to the pack, a display on a stalk
        for i, a in enumerate((-.10, 0, .10)):
            k.tube(spline([(a, 1.10, -.30), (a * 1.4, .92, -.40), (a * 1.2, .55, -.44), (a, .09, -.42)], 3), .018, 'seal', (RUBBER, GRAPHITE, RUBBER)[i], n=8, caps=(False, False))
        k.tube([(.335, 1.20, -.42), (.60, 1.20, -.42), (.60, 1.20, -.12)], .017, 'alloy', DARK_ALLOY, n=10, bend=.06, steps=3)
        monitor(k, .60, 1.24, -.06, .34, .24, 'SUIT', .15, .25, 2)
        with k.at(0, .088, -.02):
            suit(k, (.30, .305, .31), SLATE, head=True, n=18)
        k.block('suit stand', (-.6, -.6), (.6, .6), 2.2)


def ladder(k, x, H):
    """Ladder up through the low ceiling to the hatch, with its safety rail."""
    z = REAR + .24
    top = 3.36
    for s in (-1, 1):
        k.box((x + s * .24 - .015, .012, z - .035), (x + s * .24 + .015, top, z + .035), 'alloy', ALLOY, skip=('-y', '+y'))
        for y in (.5, 1.7, 2.9):
            k.box((x + s * .24 - .020, y - .03, REAR), (x + s * .24 + .020, y + .03, z - .03), 'graphite', IRON, skip=('+z', '-z'))
    for i in range(11):
        y = .30 + i * .28
        k.cyl((x - .23, y, z), (x + .23, y, z), .016, 'steel', ALLOY, n=10, caps=(False, False))
    k.box((x - .02, .4, z - .11), (x + .02, top, z - .07), 'steel', DARK_ALLOY, only=['+z', '+x', '-x'])
    # hatch ring in the ceiling
    with below(k, top - .001, z + .16):
        o = rounded(x - .46, -.46, x + .46, .46, .18, 4)
        i = offset(o, .09)
        k.plate(o, .05, .05, 'graphite', IRON, .010, [i])
        k.sheet(i, .002, 'void', INK)
        k.sheet(rect(x - .16, .385, x + .16, .400), .0515, 'signal', dim(GREEN, .7))
    k.plate(rect(x - .36, .10, x + .36, 3.2), REAR + .010, .010, 'shell', PANEL, .004)


def packs(k, w):
    """Side wall next to the ladder: life support packs on their chargers."""
    with on_right(k, w):
        z = .050
        k.plate(rect(-3.55, .62, -.95, 2.42), z + .030, .030, 'shell', PANEL, .006)
        for j, y in enumerate((.78, 1.62)):
            k.box((-3.45, y - .05, z + .03), (-1.05, y - .015, z + .24), 'graphite', IRON, skip=('-z',))
            for i in range(4):
                x = -3.12 + i * .58
                k.sheet(rect(x - .03, y + .54, x + .03, y + .58), z + .0315, 'signal', dim(GREEN if (i, j) != (1, 0) else AMBER, .8))
                if (i, j) == (2, 1):
                    k.box((x - .05, y + .15, z + .03), (x + .05, y + .40, z + .06), 'steel', DARK_ALLOY, skip=('-z',))
                    continue
                k.cbox((x - .185, y, z + .05), (x + .185, y + .50, z + .22), 'shell', SLATE, .026, skip=('-z', '-y'))
                k.plate(cut(x - .13, y + .20, x + .13, y + .43, .03), z + .226, .006, 'shell', PALE, 0)
                k.sheet(rect(x - .10, y + .08, x + .02, y + .13), z + .2212, 'gloss', INK)
                grip(k, x - .07, x + .07, y + .47, z + .215, .024, .007, 'seal', RUBBER)
    k.block('packs', (w - .35, -3.6), (w, -.95), 2.3)
