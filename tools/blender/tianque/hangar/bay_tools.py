"""Hand tools and the wall they hang on.

Every tool is drawn on the face of the board: X right, Y up from its hanging
point, Z out of the board. A dark silhouette behind it shows its place."""
from bay_parts import *

SHADE = (.034, .036, .040)       # silhouettes on the board


def _shadow(k, outline, z=.0012, grow=.007):
    k.sheet(offset(outline, -grow), z, 'print', SHADE)


def _peg(k, x, y, out=.030):
    k.cyl((x, y, 0), (x, y, out), .0035, 'steel', ALLOY, n=6, caps=(False, True))


def spanner(k, x, y, length, size, col=ALLOY):
    """Combination spanner hanging from its ring."""
    s = size
    r, shank, head = s * .86, s * .30, s * 1.12
    yo, a = -length, math.radians(15)

    def jaw(p, q):
        c, n = math.cos(a), math.sin(a)
        return p * c - q * n, yo + p * n + q * c
    out = arc(0, 0, r, math.radians(-68), math.radians(248), 9) + [(-shank * 1.1, yo + head * .95)]
    out += [jaw(*p) for p in arc(0, 0, head, math.radians(128), math.radians(236), 3)]
    out += [jaw(-s * .5, -s * 1.02), jaw(-s * .5, 0), jaw(s * .5, 0), jaw(s * .5, -s * 1.02)]
    out += [jaw(*p) for p in arc(0, 0, head, math.radians(304), math.radians(412), 3)] + [(shank * 1.1, yo + head * .95)]
    with k.at(x, y, 0):
        k.plate(out, .024, .009, 'steel', col, 0, [circle(0, 0, s * .52, 8)])
        _peg(k, 0, s * .30)


def ratchet(k, x, y, length=.27, col=ALLOY):
    with k.at(x, y, 0):
        _shadow(k, [*arc(0, 0, .024, math.radians(-55), math.radians(235), 7), (-.014, -length), (.014, -length)])
        k.lathe((0, 0, .008), (0, 0, 1), [(.023, 0), (.023, .020), (.019, .024), (0, .024)], 'steel', col, n=12)
        k.lathe((0, -.018, .020), (0, -1, 0), [(.0075, 0), (.0075, length * .42), (.0135, length * .45), (.0125, length * .92), (0, length * .95)], 'seal', RUBBER, n=10, cols=[col, RUBBER, RUBBER, RUBBER])


def torque(k, x, y, length=.56):
    """Click wrench: square head, tube, window with its scale, grip."""
    with k.at(x, y, 0):
        _shadow(k, rect(-.024, -length, .024, .030))
        k.cbox((-.020, -.026, .008), (.020, .026, .038), 'steel', ALLOY, .005, skip=('-z',))
        k.cyl((0, -.026, .023), (0, -length * .70, .023), .0125, 'steel', DARK_ALLOY, n=12, caps=(False, False))
        k.box((-.007, -length * .66, .030), (.007, -length * .54, .0370), 'gloss', INK, skip=('-z',))
        k.sheet(rect(-.004, -length * .61, .004, -length * .60), .0382, 'signal', dim(ICE, .8))
        k.lathe((0, -length * .70, .023), (0, -1, 0), [(.0125, 0), (.0175, .008), (.0165, length * .24), (.0185, length * .28), (0, length * .30)], 'seal', RUBBER, n=12)
        for yy in (-.05, -length * .72):
            k.box((-.030, yy - .009, 0), (.030, yy - .001, .040), 'alloy', DARK_ALLOY, skip=('-z',))


def driver(k, x, y, col=SLATE, bit=.05, live=GREEN):
    """Pistol driver in its charging dock."""
    body = [(-.085, .002), (.016, .002), (.030, -.112), (.080, -.112), (.074, -.006), (.094, .010), (.094, .060), (.078, .074), (-.066, .074), (-.085, .062)]
    pack = [(-.004, -.178), (.112, -.178), (.112, -.128), (.100, -.114), (.008, -.114), (-.004, -.124)]
    with k.at(x, y, 0):
        _shadow(k, body)
        k.plate(rect(-.020, -.222, .128, -.180), .090, .090, 'graphite', GRAPHITE, .004)
        k.sheet(rect(.080, -.206, .112, -.201), .0912, 'signal', live)
        k.plate(body, .074, .058, 'shell', col, .008)
        k.plate(pack, .080, .070, 'graphite', GRAPHITE, .006)
        k.plate([(.024, -.106), (.076, -.106), (.070, -.012), (.018, -.012)], .0775, .006, 'seal', RUBBER, .003)
        k.sheet(rect(-.030, .028, .060, .052), .0752, 'print', PALE)
        k.lathe((-.085, .034, .045), (-1, 0, 0), [(.027, 0), (.027, .014), (.019, .022), (.019, .052), (.0045, .060), (.0045, .058 + bit)], 'steel', DARK_ALLOY, n=12)
        k.box((-.004, -.030, .036), (.014, -.004, .056), 'shell', OCHRE if live is AMBER else PANEL, skip=('+x', '+y'))


def grinder(k, x, y):
    """Belt finisher: a slim body, its arm and the abrasive belt."""
    with k.at(x, y, 0):
        _shadow(k, cut(-.036, -.34, .036, .14, .02))
        k.lathe((0, -.33, .046), (0, 1, 0), [(0, 0), (.026, .004), (.031, .10), (.027, .15), (.034, .19), (.034, .25), (0, .262)], 'shell', SLATE, n=14, cols=[SLATE, RUBBER, SLATE, SLATE, SLATE, SLATE])
        k.box((-.013, -.07, .034), (.013, .11, .058), 'alloy', ALLOY, skip=('-z',))
        k.plate([*arc(0, .11, .020, 0, math.pi, 5), *arc(0, -.055, .020, math.pi, TAU, 5)], .062, .032, 'soft', BRONZE, 0)


def sealant(k, x, y):
    """Sealant gun with a loaded cartridge."""
    with k.at(x, y, 0):
        _shadow(k, rect(-.20, -.032, .20, .032))
        k.lathe((.045, 0, .042), (-1, 0, 0), [(.027, 0), (.027, .195), (.028, .205), (.012, .212), (.004, .27), (0, .27)], 'shell', PALE, n=14, cols=[PALE, ALLOY, ALLOY, ALLOY, ALLOY])
        k.cyl((.045, 0, .042), (.19, 0, .042), .0045, 'steel', STEEL, n=6)
        k.box((.035, -.030, .022), (.075, .034, .062), 'alloy', DARK_ALLOY)
        k.plate([(.036, -.15), (.066, -.15), (.066, -.03), (.044, -.03)], .056, .028, 'seal', RUBBER, .005)
        k.plate([(.006, -.12), (.016, -.124), (.036, -.03), (.024, -.03)], .049, .014, 'alloy', ALLOY, 0)
        for xx in (-.11, .02):
            k.box((xx, -.034, 0), (xx + .010, -.024, .058), 'alloy', DARK_ALLOY, skip=('-z',))


def mallet(k, x, y):
    with k.at(x, y, 0):
        _shadow(k, [(-.055, -.028), (-.014, -.028), (-.014, -.28), (.014, -.28), (.014, -.028), (.055, -.028), (.055, .028), (-.055, .028)])
        k.lathe((-.056, 0, .034), (1, 0, 0), [(0, 0), (.026, .003), (.024, .056), (.026, .109), (0, .112)], 'seal', RUBBER, n=12)
        k.lathe((0, -.29, .034), (0, 1, 0), [(0, 0), (.0145, .006), (.009, .15), (.009, .27)], 'graphite', GRAPHITE, n=8)


def pliers(k, x, y, length=.20, col=RUBBER):
    """Cutters and pliers: jaws in one piece, two bowed handles."""
    with k.at(x, y, 0):
        k.plate([(.013, -.022), (.017, 0), (.009, .052), (-.009, .052), (-.017, 0), (-.013, -.022)], .026, .012, 'steel', DARK_ALLOY, .003)
        for s in (-1, 1):
            h = [(.002, -.018), (.012, -.050), (.014, -length * .6), (.008, -length), (.020, -length), (.027, -length * .6), (.024, -.046), (.012, -.018)]
            k.plate(h if s > 0 else flipped(h), .026, .012, 'seal', col, 0)
        k.sheet(circle(0, -.002, .006, 8), .0272, 'steel', ALLOY)
        _peg(k, 0, -.034, .034)


def drivers(k, x, y, n=8, pitch=.036, seed=0):
    """Row of screwdrivers standing in a rack."""
    r = dice('drivers', seed)
    k.prism_x([(y - .012, 0), (y - .012, .052), (y - .004, .056), (y, .056), (y, 0)], x - .02, x + (n - 1) * pitch + .02, 'alloy', DARK_ALLOY, caps=True)
    for i in range(n):
        q, s = x + i * pitch, .90 + .07 * (i % 4) + r.random() * .05
        k.lathe((q, y + .002, .032), (0, 1, 0), [(.0085, 0), (.0125 * s, .070 * s), (.0085 * s, .080 * s), (.0110 * s, .095 * s), (0, .106 * s)], 'soft', SLATE if i % 4 else PALE, n=8)
        k.cyl((q, y - .10 * s, .032), (q, y - .012, .032), .0030, 'steel', ALLOY, n=6, caps=(True, False))


def caliper(k, x, y):
    with k.at(x, y, 0):
        _shadow(k, rect(-.052, -.31, .016, .026))
        k.plate(rect(-.0085, -.30, .0085, .012), .020, .005, 'steel', ALLOY, 0)
        for o in ([(-.050, -.006), (-.044, -.012), (-.0085, -.022), (-.0085, .012)], [(-.050, -.096), (-.044, -.104), (-.0085, -.120), (-.0085, -.076)]):
            k.plate(o, .019, .004, 'steel', ALLOY, 0)
        k.plate(rect(-.020, -.142, .030, -.072), .030, .014, 'graphite', GRAPHITE, .002)
        k.sheet(rect(-.012, -.116, .022, -.092), .0312, 'gloss', INK)
        k.sheet(rect(-.006, -.107, .016, -.101), .0324, 'signal', dim(ICE, .5))


def clamp(k, x, y, length=.42):
    """Bar clamp."""
    with k.at(x, y, 0):
        _shadow(k, rect(-.105, -length, .018, .016))
        k.box((-.006, -length, .012), (.006, .016, .034), 'steel', ALLOY)
        m = -length * .52
        for a, b in ((-.012, .019), (m - .014, m + .014)):
            k.cbox((-.105, a, .010), (.014, b, .036), 'graphite', IRON_PALE, .004, skip=('-z',))
        k.lathe((-.088, m - .20, .023), (0, 1, 0), [(0, 0), (.014, .004), (.013, .085), (.0055, .09), (.0055, .28)], 'soft', SLATE, n=8, cols=[SLATE, SLATE, SLATE, STEEL])


def scope(k, x, y):
    """Inspection scope: a reader in its dock with the probe coiled under it."""
    with k.at(x, y, 0):
        k.plate(cut(-.060, -.10, .060, .085, .010), .044, .030, 'graphite', SLATE, .005)
        k.sheet(rect(-.048, -.025, .048, .072), .0452, 'gloss', INK)
        k.band(circle(0, .024, .034, 14), circle(0, .024, .030, 14), .0464, .0464, 'signal', dim(ICE, .16))
        for i in range(3):
            k.cyl((-.03 + i * .03, -.060, .044), (-.03 + i * .03, -.060, .049), .008, 'soft', PANEL, n=8, caps=(False, True))
        k.box((-.066, -.125, 0), (.066, -.10, .055), 'alloy', DARK_ALLOY, skip=('-z',))
        for i in range(2):
            R = .082 + i * .006
            k.tube([(R * math.sin(a), -.215 + R * math.cos(a), .016 + i * .012) for a in np.linspace(0, TAU, 15)], .0055, 'seal', RUBBER, n=4, caps=(False, False))
        _peg(k, 0, -.143, .046)


def tee(k, x, y, length, col=SLATE):
    """T-handle key."""
    with k.at(x, y, 0):
        k.cyl((-.034, 0, .026), (.034, 0, .026), .0095, 'soft', col, n=10)
        k.cyl((0, -.008, .026), (0, -length, .026), .0036, 'steel', ALLOY, n=6, caps=(False, True))


def square(k, x, y, s=.24):
    """Try square with a graduated blade."""
    with k.at(x, y, 0):
        o = [(0, 0), (s, 0), (s, .034), (.034, .034), (.034, s * 1.25), (0, s * 1.25)]
        _shadow(k, o)
        k.plate(o, .016, .006, 'steel', ALLOY, 0)
        k.box((-.012, -.004, .008), (s * .82, .012, .026), 'graphite', GRAPHITE)
        for i in range(8):
            k.sheet(rect(.020 if i % 4 else .012, .06 + i * .026, .034, .0612 + i * .026), .0172, 'print', INK)


def bins(k, x0, x1, y, n):
    """Small parts bins on a rail."""
    k.box((x0 - .02, y + .060, 0), (x1 + .02, y + .092, .010), 'alloy', DARK_ALLOY, skip=('-z',))
    for i, (q, e) in enumerate(split(x0, x1, [1] * n)):
        e -= .010
        col = PANEL if i % 2 else GRAPHITE
        k.prism_x([(y, .012), (y, .105), (y + .050, .126), (y + .056, .122), (y + .010, .100), (y + .008, .018), (y + .105, .018), (y + .105, .012)], q + .003, e - .003, 'shell', col)
        for s in (q, e - .003):
            k.prism_x([(y, .012), (y, .105), (y + .055, .127), (y + .105, .040), (y + .105, .012)], s, s + .003, 'shell', col, caps=True)
        with k.lying(0, y + .040, .018):
            k.sheet(rect(q + .004, -.080, e - .004, 0), 0, 'steel', (BRONZE, ALLOY, DARK_ALLOY)[i % 3])
        k.quad((q + .02, y + .012, .1085), (e - .02, y + .012, .1085), (e - .02, y + .038, .1195), (q + .02, y + .038, .1195), 'print', PALE)


def board(k, x0, x1, y0, y1, seed=0, bays=4):
    """The tool wall: panels between slotted rails, tools in their places."""
    k.sheet(rect(x0, y0, x1, y1), -.022, 'graphite', INK)
    cells = split(x0, x1, [1] * bays)
    k.field([rect(a, y0, b, y1) for a, b in cells], 0, .020, 'shell', SLATE, gap=.008, bevel=.0025)
    for a, b in cells[:-1]:
        # slotted upright over the joint
        k.plate(rect(b - .016, y0, b + .016, y1), .012, .012, 'alloy', DARK_ALLOY, .002)
        for i in range(int((y1 - y0) / .10)):
            y = y0 + .05 + i * .10
            k.sheet(rect(b - .003, y - .020, b + .003, y + .020), .0132, 'void', INK)
    order = [_spanners, _power, _measure, _forming]
    if seed % 2:
        order = [_measure, _power, _forming, _spanners]
    for (a, b), fill in zip(cells, order):
        with k.at(a, y0, 0):
            fill(k, b - a, y1 - y0, seed)


def _spanners(k, w, h, seed):
    n = 8
    for i in range(n):
        f = 1 - i / (n - 1)
        spanner(k, .10 + (w - .20) * i / (n - 1), h - .10, .15 + .19 * f, .015 + .019 * f)
    for i in range(7):
        tee(k, .13 + (w - .26) * i / 6, h - .60, .22 - .014 * i, SLATE if i % 2 else PANEL)
    drivers(k, .11, h - .98, 10, (w - .22) / 9, seed)
    y = .045
    k.prism_x([(y, 0), (y, .075), (y + .018, .079), (y + .018, .075), (y + .006, .071), (y + .006, 0)], .05, w - .05, 'alloy', DARK_ALLOY, caps=True)
    for i in range(14):
        s = .011 + .0012 * i
        q = .09 + (w - .18) * i / 13
        k.cyl((q, y + .006, .038), (q, y + .040 + s, .038), s, 'steel', ALLOY if i % 2 else DARK_ALLOY, n=10, caps=(False, True))


def _power(k, w, h, seed):
    for i, (c, live) in enumerate(((SLATE, GREEN), (PANEL, GREEN), (SLATE, AMBER))):
        driver(k, .20 + i * (w - .24) / 3, h - .14, c, .03 + .03 * i, live)
    sealant(k, w * .36, h - .52)
    grinder(k, w - .30, h - .62)
    scope(k, w - .13, h - .58)
    for i in range(5):
        pliers(k, .12 + i * .115, h - .84, .22 - .018 * i, RUBBER if i % 2 else SLATE)
    bins(k, .06, w - .36, .05, 4)


def _measure(k, w, h, seed):
    caliper(k, .13, h - .09)
    caliper(k, .26, h - .09)
    for i, L in enumerate((.74, .62, .50)):
        torque(k, .40 + i * .11, h - .08, L)
    for i in range(5):
        ratchet(k, .75 + i * (w - .87) / 4, h - .10, .34 - .035 * i)
    square(k, w - .46, h - .98, .30)
    L = w - .20
    with k.at(.10, .16, 0):
        # straight edge in two clips
        k.plate(rect(0, 0, L, .055), .020, .010, 'alloy', ALLOY, .001)
        for i in range(11):
            q = .02 + (L - .04) * i / 10
            k.sheet(rect(q - .0008, .039, q + .0008, .053 if i % 5 == 0 else .047), .0212, 'print', INK)
        for q in (.10, L - .12):
            k.box((q, -.010, 0), (q + .020, .063, .024), 'graphite', GRAPHITE, skip=('-z',))


def _forming(k, w, h, seed):
    for i, L in enumerate((.56, .50, .42)):
        clamp(k, .18 + i * .20, h - .08, L)
    mallet(k, w - .42, h - .10)
    mallet(k, w - .27, h - .10)
    pliers(k, w - .12, h - .13, .27)
    pliers(k, w - .12, h - .48, .23, SLATE)
    sealant(k, w - .38, h - .56)
    bins(k, .06, w - .06, .24, 6)
    bins(k, .06, w - .06, .05, 6)
