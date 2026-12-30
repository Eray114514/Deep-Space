"""Cargo gates to the locks behind the hangar wall. One is shut, one stands
half up with the lit lock behind it."""
from bay_cargo import carrier, container
from bay_parts import *

REAR = BACK + .05
HALF, TOP = 5.60, 5.46           # clear opening of the gate
GATE = -1.35                     # front of its leaf
SEG = 1.10                       # height of a segment


def build(k, w, h, seed=0, mirror=False):
    H = h - SILL
    lift = 0 if seed == 0 else 2.96
    with k.at(mirror='x' if mirror else None):
        floor(k, w, 6, DECK, rows=(1.05,), ramps=[(-2.1, 2.1)])
        portal(k, w, H, seed)
        leaf(k, lift)
        for s in (-1, 1):
            guide(k, s, lift)
        console(k, HALF + 1.62, seed)
        if lift:
            lock(k, seed)
            carrier_load(k)
        else:
            stand(k, -HALF - 1.55)


def portal(k, w, H, seed):
    """The wall the gate stands in: jambs, lintel with the lamps and the name."""
    z = -.72
    out = HALF + .34
    for s in (-1, 1):
        a, b = sorted((s * out, s * w))
        k.plate(rect(a, .02, b, H), z, .30, 'shell', PANEL, .012, skip=())
        # joints of the plating, and a base
        k.sheet(rect(a + .01, 3.42, b - .01, 3.436), z + .0015, 'void', INK)
        k.box((a, .012, z - .02), (b, .16, z + .025), 'graphite', GRAPHITE, only=['+z', '+y'])
        # reveal of the opening, stepped
        e = s * (out - .002)
        k.quad(*[(e, y, q) for y, q in (((0, z), (0, GATE - .1), (TOP + .3, GATE - .1), (TOP + .3, z)) if s < 0 else ((0, GATE - .1), (0, z), (TOP + .3, z), (TOP + .3, GATE - .1)))], 'graphite', IRON)
        # a slim lamp in the corner of the reveal
        q0, q1 = sorted((s * (out - .002), s * (out - .05)))
        k.box((q0, .30, z - .13), (q1, TOP, z - .08), 'graphite', IRON_PALE, only=['+z', '-x' if s > 0 else '+x'])
        k.sheet(rect(q0 + .008, .36, q1 - .008, TOP - .06), z - .0785, 'lamp', dim(DAY, .55))
        k.light('area', (s * (out - .06), TOP / 2, z - .10), (-s, 0, -.35), DAY, 60, size=.05, size_y=TOP - .5, spread=math.radians(160))
    text(k, ('2', '6')[seed], 1.30, SLATE, -out - 1.75, 3.85, z + .001)
    k.plate(rect(-out, TOP + .30, out, H), z, .30, 'shell', PANEL, .012)
    k.quad((-out, TOP + .298, GATE - .1), (out, TOP + .298, GATE - .1), (out, TOP + .298, z), (-out, TOP + .298, z), 'graphite', IRON)
    with below(k, TOP + .297, (z + GATE) / 2 + .10):
        k.plate(rect(-HALF + .1, -.085, HALF - .1, .085), .020, .020, 'graphite', GRAPHITE, .004)
        k.sheet(rect(-HALF + .2, -.055, HALF - .2, .055), .0215, 'lamp', dim(DAY, .8))
        for s in (-1, 1):
            k.light('area', (s * HALF / 2, 0, .035), (0, -.30, 1), DAY, 420, size=HALF - .4, size_y=.11, spread=math.radians(165))
    # name and state in the lintel
    y0, y1 = TOP + .52, H - .24
    k.plate(rect(-2.6, y0, 2.6, y1), z + .030, .030, 'graphite', GRAPHITE, .008)
    text(k, 'LOCK ' + ('2', '6')[seed], .52, PALE, -2.36, y0 + .23, z + .030)
    k.plate(rect(.55, y0 + .10, 2.48, y1 - .10), z + .036, .006, 'gloss', INK, .002)
    c = dim(GREEN if seed == 0 else AMBER, .8)
    text(k, 'SEALED' if seed == 0 else 'OPENING', .30, dim((.8, .9, 1), .6), .70, y0 + .36, z + .036, fin='signal')
    k.sheet(rect(.70, y0 + .20, 2.34 if seed == 0 else 1.50, y0 + .235), z + .0375, 'signal', c)
    for s in (-1, 1):
        q = s * 4.35
        k.plate(rect(q - 1.05, y0, q + 1.05, y1), z + .012, .012, 'graphite', GRAPHITE, .004, [rect(q - .98, y0 + .07, q + .98, y1 - .07)])
        louvre(k, q - .98, y0 + .07, q + .98, y1 - .07, z + .008, pitch=.075, depth=.03, blade=.006)


def leaf(k, lift):
    """Segments with chamfered edges, interlocking; stiffeners, sockets of the
    bolts, seals between them."""
    n = 5
    e = HALF + .12
    bays = (-HALF - .12, -2.30, 2.30, HALF + .12)
    for i in range(n):
        y0 = .055 + i * SEG + lift
        if y0 > TOP + .2:
            break
        y1 = y0 + SEG - .030
        z = GATE
        # body: a deep chamfer above and below, a flat middle
        s = [(y0, z - .34), (y0, z - .06), (y0 + .085, z), (y1 - .085, z), (y1, z - .06), (y1, z - .34)]
        k.prism_x(s, -e, e, 'shell', SLATE, caps=False)
        k.sheet(rect(-e, y1 - .01, e, y1 + .04), z - .115, 'seal', RUBBER)
        # raised fields between the stiffeners
        for a, b in zip(bays, bays[1:]):
            o = cut(a + (.20 if a > -5 else .80), y0 + .17, b - (.20 if b < 5 else .80), y1 - .17, .07)
            k.plate(o, z + .030, .030, 'shell', PANEL, .014)
        for x in bays[1:-1]:
            q = [(y0 + .02, z - .05), (y0 + .11, z + .085), (y1 - .11, z + .085), (y1 - .02, z - .05)]
            k.prism_x(q, x - .15, x + .15, 'graphite', IRON, caps=True)
            for v in (y0 + .20, y1 - .20):
                for u in (-.07, .07):
                    k.cyl((x + u, v, z + .085), (x + u, v, z + .099), .026, 'steel', ALLOY, n=6, caps=(False, True))
            k.cyl((x, y1 - .13, z + .02), (x, y1 + .16, z + .02), .050, 'steel', DARK_ALLOY, n=12)
    y = .055 + lift
    # foot of the leaf: seal and guide pins
    k.box((-e, y - .055, GATE - .28), (e, y, GATE - .05), 'seal', RUBBER, only=['+z', '-y', '-z'])
    for s in (-1, 1):
        for x in (2.30, 4.40):
            k.cyl((s * x, y - .05, GATE - .165), (s * x, y - (.16 if lift else .0), GATE - .165), .055, 'steel', ALLOY, n=14)
    # closing piece over the upper edge
    if not lift:
        k.box((-HALF, .055 + n * SEG - .03, GATE - .30), (HALF, TOP + .32, GATE - .06), 'graphite', IRON, only=['+z'])
    # threshold: machined sill with the groove of the seal
    with k.lying(0, .0165, GATE - .165):
        k.sheet(rect(-e, -.42, e, .36), 0, 'steel', DARK_ALLOY)
        k.sheet(rect(-e, -.12, e, .12), .0015, 'void', INK)
        for x in (-4.40, -2.30, 2.30, 4.40):
            k.sheet(circle(x, 0, .075, 14), .0035, 'steel', ALLOY)
            k.sheet(circle(x, 0, .056, 14), .0050, 'void', INK)


def guide(k, s, lift):
    """Column beside the leaf: three lock housings with their bolts."""
    x = HALF + .02
    m = 'x' if s > 0 else None
    with k.at(mirror=m):
        X = -x
        z = GATE + .13
        # column in front of the edge of the leaf
        k.box((X - .34, .012, GATE + .02), (X + .13, TOP + .3, z), 'graphite', IRON, only=['+z', '+x'])
        k.sheet(rect(X - .22, .3, X - .19, TOP), z + .0015, 'void', INK)
        k.sheet(rect(X - .10, .3, X - .07, TOP), z + .0015, 'void', INK)
        for y in (.98, 2.72, 4.46):
            k.cbox((X - .30, y - .34, z - .01), (X + .24, y + .34, z + .235), 'shell', SLATE, .016)
            k.plate(rect(X - .23, y - .25, X + .10, y + .25), z + .243, .008, 'graphite', GRAPHITE, .002)
            screws(k, corners(X - .23, y - .25, X + .10, y + .25, .032), z + .243, .012)
            # bolt: out of the housing into its keeper on the leaf
            out = 0 if lift else 1
            k.cyl((X + .20, y, z + .11), (X + .29 + out * .22, y, z + .11), .075, 'steel', STEEL, n=20)
            k.lathe((X + .235, y, z + .11), (1, 0, 0), [(.10, 0), (.115, .008), (.115, .035), (.075, .040)], 'steel', DARK_ALLOY, n=20)
            if out:
                k.cbox((X + .40, y - .17, GATE + .02), (X + .62, y + .17, z + .215), 'graphite', IRON_PALE, .016)
                hexes(k, (X + .51, y, z + .215), (0, 0, 1), .115, 4, .015, turn=.5)
            k.sheet(rect(X - .20, y + .15, X + .07, y + .165), z + .2445, 'signal', dim(AMBER if lift else GREEN, .8))
        # one shaft drives the three of them; motor at the foot
        k.cyl((X - .02, .30, z + .09), (X - .02, 5.2, z + .09), .032, 'steel', ALLOY, n=12)
        for y in (.60, 1.85, 3.59, 4.86):
            k.lathe((X - .02, y - .06, z + .09), (0, 1, 0), [(.032, 0), (.060, .002), (.060, .055), (.052, .057), (.052, .063), (.060, .065), (.060, .118), (.032, .12)], 'steel', DARK_ALLOY, n=14)
        k.cbox((X - .13, .02, z), (X + .09, .42, z + .20), 'graphite', IRON_PALE, .014)
        k.tube([(X - .20, .02, z + .05), (X - .20, 4.2, z + .05)], .018, 'seal', RUBBER, n=8, caps=(False, False))
        k.tube([(X - .25, .02, z + .05), (X - .25, 4.2, z + .05)], .018, 'seal', RUBBER, n=8, caps=(False, False))


def console(k, x, seed):
    """Wall station beside the gate: display, keys, the manual release."""
    z = -.72
    with k.at(x, 0, z):
        k.cbox((-.52, .86, -.01), (.52, 1.96, .17), 'graphite', GRAPHITE, .018)
        monitor(k, 0, 1.60, .185, .90, .52, 'LOCK', 0, 0, seed + 4, shell=False)
        keypad(k, -.26, 1.10, .17, .30, .34, 4, 4, {(1, 2): ICE, (3, 0): GREEN})
        # release: a pull handle in a dished recess
        hole = rounded(.06, .93, .42, 1.27, .05, 3)
        k.plate(rect(.03, .90, .45, 1.30), .176, .006, 'shell', PALE, .002, [hole])
        sunk(k, hole, .174, .06, 'graphite', INK, ('graphite', INK))
        k.box((.10, 1.075, .15), (.38, 1.125, .19), 'shell', OCHRE)
        for q in (.12, .34):
            k.box((q, 1.08, .115), (q + .02, 1.12, .15), 'steel', ALLOY, only=['+x', '-x', '+y', '-y'])
        k.sheet(rect(.10, .96, .38, .975), .1155, 'print', PALE)
        # conduit up the wall
        for q in (-.30, -.22, -.14):
            k.cyl((q, 1.96, .06), (q, 5.7, .06), .020, 'alloy', DARK_ALLOY, n=10, caps=(False, False))
        for y in (2.6, 3.9, 5.2):
            k.box((-.35, y - .02, 0), (-.09, y + .02, .085), 'graphite', GRAPHITE, skip=('-z',))
        k.block('gate console', (-.55, 0), (.55, .2), 2)


def stand(k, x):
    """Fire point on the other jamb: two bottles and a hose reel in a cabinet
    let into the wall."""
    z = -.72
    with k.at(x, 0, z):
        cells = [rounded(-.69, .62, -.03, 2.08, .05, 3), rounded(.03, .62, .69, 2.08, .05, 3)]
        k.plate(rect(-.76, .55, .76, 2.15), .16, .17, 'shell', PALE, .014, cells)
        for o in cells:
            sunk(k, o, .152, .14, 'graphite', GRAPHITE, ('shell', SLATE))
        with k.at(x=-.36):
            for q in (-.15, .15):
                r = .098
                k.lathe((q, .70, .13), (0, 1, 0), [(.07, 0), (r, .03), (r, .72), (r * .7, .82), (.035, .86), (.035, .94), (0, .95)], 'shell', PANEL, n=16, cols=[GRAPHITE, PANEL, PANEL, PANEL, ALLOY, ALLOY])
                for v in (.92, 1.28):
                    k.box((q - .108, v, .03), (q + .108, v + .035, .24), 'graphite', IRON_PALE, only=['+z', '+y', '-y', '+x', '-x'])
                k.box((q - .02, 1.625, .11), (q + .10, 1.655, .155), 'steel', ALLOY)
                k.tube([(q, 1.60, .16), (q - .03, 1.52, .25), (q - .05, 1.30, .255)], .012, 'seal', RUBBER, n=8, bend=.04, steps=2)
        with k.at(x=.36):
            prof = [(.265, 0), (.265, .015), (.235, .017)] + [(r + d, z) for r in (.215, .175, .135) for d, z in ((.018, .085), (-.0, .108), (-.018, .085))] + [(.10, .06), (.07, .12), (0, .122)]
            k.lathe((0, 1.42, .03), (0, 0, 1), prof, 'seal', RUBBER, n=22, cols=[PANEL, PANEL] + [RUBBER] * 9 + [ALLOY, ALLOY, ALLOY])
            k.tube(spline([(.23, 1.40, .10), (.25, 1.18, .13), (.16, .92, .15), (.02, .80, .15), (-.08, .86, .15)], 3), .020, 'seal', RUBBER, n=10)
            k.cyl((-.06, .845, .15), (-.18, .93, .15), .030, 'steel', ALLOY, n=12)
            k.box((-.20, .74, .03), (-.10, .82, .17), 'graphite', IRON_PALE)
        text(k, 'FIRE', .10, SLATE, -.72, 2.22, .001)


def lock(k, seed):
    """The chamber behind: ribs with lamps, wall panels, the inner gate."""
    x, top = HALF - .15, 4.70
    z0, z1 = GATE - .36, REAR + .02
    for s in (-1, 1):
        k.face([(s * x, 0, z0), (s * x, 0, z1), (s * x, top, z1), (s * x, top, z0)], (-s, 0, 0), 'shell', SLATE)
        k.face([(s * (x + .4), 0, z0), (s * x, 0, z0), (s * x, 6, z0), (s * (x + .4), 6, z0)], (0, 0, 1), 'graphite', GRAPHITE)
    k.quad((-x, top, z1), (x, top, z1), (x, top, z0), (-x, top, z0), 'graphite', GRAPHITE)
    for z in (-2.35, -3.55):
        for s in (-1, 1):
            a, b = sorted((s * x, s * (x - .22)))
            k.box((a, .012, z - .13), (b, top, z + .13), 'graphite', IRON, only=['+z', '-x' if s > 0 else '+x'])
            k.sheet(rect(a + .06, .5, b - .06, top - .25), z + .1315, 'lamp', dim(DAY, .5))
            k.light('area', (s * (x - .11), 2.5, z + .15), (-s * .5, 0, 1), DAY, 40, size=.08, size_y=3.6, spread=math.radians(170))
        k.box((-x, top - .24, z - .13), (x, top, z + .126), 'graphite', IRON, only=['+z', '-y'])
        with below(k, top - .2402, z):
            k.sheet(rect(-x + .5, -.06, x - .5, .06), .001, 'lamp', dim(DAY, .8))
            k.light('area', (0, 0, .015), (0, 0, 1), DAY, 260, size=2 * x - 1.2, size_y=.12, spread=math.radians(170))
    # inner gate, shut
    for i in range(4):
        y0 = .06 + i * SEG
        y1 = y0 + SEG - .03
        k.prism_x([(y0, z1), (y0 + .07, z1 + .10), (y1 - .07, z1 + .10), (y1, z1)], -x, x, 'shell', SLATE, caps=False)
        for a, b in zip((-5.2, -2.3, 2.3), (-2.3, 2.3, 5.2)):
            k.plate(cut(a + .2, y0 + .2, b - .2, y1 - .2, .07), z1 + .125, .025, 'shell', PANEL, .012)
    k.sheet(rect(-1.55, 2.62, 1.55, 2.66), z1 + .127, 'signal', dim(GREEN, .8))


def carrier_load(k):
    """A driverless carrier on its way out with a container."""
    with k.at(.35, 0, -1.42):
        for z in (-.75, .75):
            carrier(k, 0, z - .35, 0)
        container(k, 0, .372, 1.02, PALE, 'C 208', d=2.8, side=True)
