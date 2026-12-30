"""Cargo stores: standard containers in two levels, a stacker crane in front
of the rack, or a roller shutter half down over a store of small cases."""
from bay_parts import *

REAR = BACK + .05
CW, CH, CD = 2.40, 2.34, 2.80    # container: breadth, height, length
PITCH = 2.78                     # of the columns
LEVELS = (.20, 3.02)             # undersides of the containers
FACE = -1.92                     # their doors
AISLE = -.98                     # line of the crane


def build(k, w, h, seed=0, mirror=False):
    H = h - SILL
    with k.at(mirror='x' if mirror else None):
        n = int((2 * w - .5) // PITCH)
        x0 = -n * PITCH / 2
        shell(k, w, H, seed)
        rack(k, x0, n, H)
        plan = STOCK[seed]
        for (i, j), (col, code) in plan.items():
            if i < n:
                container(k, x0 + (i + .5) * PITCH, LEVELS[j], FACE, col, code)
        if seed == 2:
            shutter(k, w, 4.05, H)
            light_bar(k, -w + 1.2, w - 1.2, 5.92, -1.15, 620, H, up=.2)
            carrier(k, 1.15, -.92, .22)
            with k.at(1.15, .36, -.92, ry=.22):
                for x, y, q, d, col in ((-.42, 0, .74, .9, SLATE), (.42, 0, .74, .9, GRAPHITE), (-.42, .507, .74, .9, SLATE)):
                    case(k, x, y, 0, q, .50, d, col)
        else:
            col, low, code = ((2, 1, 'C 214'), (3, 0, 'C 087'))[seed]
            x = x0 + (col + .5) * PITCH
            y = LEVELS[low] if low else .62
            crane(k, x, y, H, w)
            container(k, x, y, -.36 if low else -.30, PALE, code, side=True)
        for a in range(n):
            if (a, 0) not in plan or (a, 1) not in plan:
                slot(k, x0 + (a + .5) * PITCH, [j for j in (0, 1) if (a, j) not in plan])


# Which slots are full: (column, level) -> (colour, code)
STOCK = [
    {(0, 0): (SLATE, 'C 102'), (1, 0): (PANEL, 'C 118'), (3, 0): (GRAPHITE, 'C 071'), (4, 0): (PALE, 'C 230'), (5, 0): (SLATE, 'C 109'),
     (0, 1): (PANEL, 'C 144'), (1, 1): (SLATE, 'C 156'), (3, 1): (PANEL, 'C 160'), (5, 1): (GRAPHITE, 'C 033')},
    {(0, 0): (PALE, 'C 301'), (1, 0): (GRAPHITE, 'C 054'), (2, 0): (SLATE, 'C 322'), (5, 0): (PANEL, 'C 340'),
     (0, 1): (SLATE, 'C 311'), (2, 1): (PANEL, 'C 317'), (3, 1): (GRAPHITE, 'C 048'), (4, 1): (SLATE, 'C 329'), (5, 1): (PALE, 'C 335')},
    {(0, 0): (PANEL, 'C 412'), (1, 0): (SLATE, 'C 420'), (3, 0): (GRAPHITE, 'C 029'), (0, 1): (SLATE, 'C 431'), (1, 1): (PANEL, 'C 433'), (2, 1): (SLATE, 'C 438'), (3, 1): (PANEL, 'C 440')},
]


def shell(k, w, H, seed):
    floor(k, w, 6, DECK, rows=(1.75,), ramps=[(-1.6, 1.4)] if seed != 2 else [(-.6, 2.4)])
    skirting(k, -w, w)
    k.sheet(rect(-w, 0, w, H), REAR, 'shell', GRAPHITE)
    lining(k, w)
    light_bar(k, -w + 1.4, -.5, 6.42, -.62, 560, H, up=.3)
    light_bar(k, .5, w - 1.4, 6.42, -.62, 560, H, up=.3)


def container(k, x, y, z, col, code, d=CD, side=False):
    """End-on: frame, corner castings, two doors with their locking bars, a
    data plate. Its sides show only where the next slot is empty."""
    W, h = CW / 2, CH
    with k.at(x, y, z):
        c = .16
        k.box((-W, .02, -d), (W, h, -.079), 'shell', col, only=['+x', '-x', '+y'])
        ground = dim(col, .55) if col[0] > .08 else col
        # end frame
        k.plate(rect(-W, 0, W, h), 0, .08, 'graphite' if col[0] < .08 else 'shell', ground, .010, [rect(-W + .10, .17, W - .10, h - .13)])
        for a in (-1, 1):
            for b in (0, 1):
                q0, q1 = sorted((a * (W + .006), a * (W - c)))
                v0, v1 = (-.012, .125) if b == 0 else (h - .125, h + .012)
                k.plate(rect(q0, v0, q1, v1), .014, .16, 'graphite', IRON_PALE, .008, [rounded((q0 + q1) / 2 - .038, (v0 + v1) / 2 - .026, (q0 + q1) / 2 + .038, (v0 + v1) / 2 + .026, .022, 2)])
                k.sheet(rect((q0 + q1) / 2 - .05, (v0 + v1) / 2 - .035, (q0 + q1) / 2 + .05, (v0 + v1) / 2 + .035), -.03, 'void', INK)
            # side: raised fields between the posts
            if side:
                with k.frame((a * W, 0, 0), (0, 0, -a), (0, 1, 0)):
                    m = 3
                    lo, hi = sorted((a * .20, a * (d - .16)))
                    k.field([rect(p, u, q, v) for p, q in split(lo, hi, (1,) * m) for u, v in ((.17, 1.12), (1.12, h - .14))], .022, .022, 'shell', col, gap=.075, bevel=.018, backing=False)
            # door leaf
            e0, e1 = sorted((a * .008, a * (W - .115)))
            k.plate(rect(e0, .185, e1, h - .145), -.018, .03, 'shell', col, .006, edge=('graphite', INK))
            # raised fields between the bars
            f0, f1 = sorted((a * .205, a * .675))
            for v0, v1 in ((.30, .96), (1.14, 1.90)):
                k.plate(cut(f0, v0, f1, v1, .045), -.007, .011, 'shell', col, .006)
            for v in (.42, 1.05, 1.68):
                hinge(k, a * (W - .115), v + .15, -.018, .11, .013)
            # locking bars with keepers, one handle each
            for s in (.16, .72):
                q = a * s
                k.box((q - .017, .19, -.006), (q + .017, h - .15, .022), 'steel', ALLOY, skip=('-z', '+y', '-y'))
                for v in (.24, h - .20):
                    k.box((q - .046, v - .032, -.018), (q + .046, v + .032, .034), 'graphite', IRON_PALE, skip=('-z',))
                k.box((q - .030, 1.00, -.018), (q + .030, 1.10, .030), 'graphite', IRON_PALE, skip=('-z',))
            q = a * .16
            k.box((min(q, q + a * .30), 1.035, .030), (max(q, q + a * .30), 1.070, .046), 'steel', ALLOY, skip=('-z',))
        k.sheet(rect(-.007, .185, .007, h - .145), -.030, 'seal', RUBBER)
        # data plate and state
        k.plate(rect(.30, 1.44, .58, 1.82), .003, .010, 'gloss', INK, .002)
        k.sheet(rect(.33, 1.765, .55, 1.780), .0044, 'signal', dim(ICE, .55))
        for i in range(4):
            k.sheet(rect(.33, 1.70 - i * .055, .33 + (.20, .13, .17, .09)[i], 1.71 - i * .055), .0044, 'signal', dim((.8, .9, 1), .22))
        text(k, code, .135, PALE if col[0] < .2 else GRAPHITE, -.665, h - .36, -.018)


def rack(k, x0, n, H):
    """Uprights, beams, a strip of light under each beam."""
    x1, z = x0 + n * PITCH, FACE + .10
    top = LEVELS[1] + CH + .22
    for i in range(n + 1):
        x = x0 + i * PITCH
        # front post: open section with a row of slots
        k.plate(rect(x - .085, 0, x + .085, top - .004), z, .14, 'graphite', IRON, .006)
        for v in np.arange(.42, top - .1, .46):
            k.sheet(rect(x - .022, v, x + .022, v + .10), z + .0015, 'void', INK)
        k.box((x - .16, 0, z - .16), (x + .16, .020, z + .06), 'steel', DARK_ALLOY, skip=('-y',))
        hexes(k, (x, .020, z + .034), (0, 1, 0), .125, 2, .014)
        k.box((x - .06, 0, REAR), (x + .06, top, z - .14), 'graphite', GRAPHITE, only=['+x', '-x'])
    for y in (LEVELS[1] - .02, top):
        k.prism_x([(y - .20, z - .12), (y - .20, z + .020), (y - .185, z + .035), (y - .015, z + .035), (y, z + .020), (y, z - .12)], x0 - .090, x1 + .090, 'shell', PANEL, caps=True)
        for i in range(n):
            x = x0 + (i + .5) * PITCH
            k.sheet(rect(x - .16, y - .135, x + .16, y - .065), z + .0365, 'print', SLATE)
            k.sheet(rect(x - .145, y - .110, x + .02 + .05 * (i % 3), y - .092), z + .0380, 'print', PALE)
            lamp_dot(k, x + .26, y - .10, z + .035, GREEN if (i * 5 + int(y)) % 4 else AMBER, .012)
        with below(k, y - .2005, z - .02):
            k.sheet(rect(x0 + .1, -.030, x1 - .1, .030), .001, 'lamp', dim(DAY, .7))
            for i in range(0, n, 3):
                a, b = x0 + i * PITCH, x0 + min(n, i + 3) * PITCH
                k.light('area', ((a + b) / 2, .02, .012), (0, .55, 1), DAY, 80, size=b - a - .3, size_y=.05, spread=math.radians(165))
    k.block('containers', (x0, REAR), (x1, z + .05), top)


def slot(k, x, levels):
    """An empty place: rails with rollers, stops at the rear."""
    for j in levels:
        y = LEVELS[j] - .02
        for s in (-1, 1):
            q = x + s * .98
            k.box((q - .11, y - .10, REAR), (q + .11, y - .03, FACE + .02), 'steel', DARK_ALLOY, only=['+y', '+z', '+x', '-x'])
            for i in range(7):
                v = FACE - .10 - i * .40
                k.cyl((q - .07, y - .032, v), (q + .07, y - .032, v), .034, 'steel', ALLOY, n=10)
        k.box((x - 1.1, y + .15, REAR), (x + 1.1, y + .32, REAR + .10), 'graphite', IRON, skip=('-z',))
        k.light('area', (x, y + CH - .05, FACE - .9), (0, -1, -.35), DAY, 16, size=1.8, size_y=.3, spread=math.radians(170))
        with k.at(x, y + .235, REAR + .10):
            k.sheet(rect(-.5, -.012, .5, .012), .0015, 'signal', dim(ICE, .5))


def crane(k, x, y, H, w):
    """Stacker crane: two masts between a floor rail and a rail under the
    ceiling, a platform between them with a roller bed."""
    top = H - .52
    z = AISLE
    # rails over the whole bay
    k.prism_x([(.015, z - .09), (.015, z + .09), (.035, z + .09), (.045, z + .035), (.085, z + .035), (.085, z - .035), (.045, z - .035), (.035, z - .09)], -w + .25, w - .25, 'steel', DARK_ALLOY, caps=True)
    k.prism_x([(top + .10, z - .10), (top + .10, z + .10), (top + .13, z + .10), (top + .13, z + .02), (top + .30, z + .02), (top + .30, z - .02), (top + .13, z - .02), (top + .13, z - .10)], -w + .06, w - .06, 'graphite', IRON_PALE, caps=True)
    for q in np.linspace(-w + 1.2, w - 1.2, 5):
        k.box((q - .05, top + .30, z - .05), (q + .05, H, z + .05), 'graphite', GRAPHITE, only=['+z', '-z', '+x', '-x'])
    for s in (-1, 1):
        q = x + s * 1.52
        # bogie on the floor rail
        k.cbox((q - .36, .10, z - .17), (q + .36, .40, z + .17), 'shell', PANEL, .020)
        for a in (-1, 1):
            k.cyl((q + a * .24, .165, z + .045), (q + a * .24, .165, z - .045), .085, 'steel', ALLOY, n=16)
        k.cbox((q - .20, .40, z - .15), (q + .20, .66, z + .15), 'graphite', IRON, .012)
        k.sheet(rect(q - .30, .20, q + .30, .22), z + .1712, 'signal', dim(ICE, .7))
        # mast: box with a guide groove facing the platform
        k.cbox((q - .10, .66, z - .14), (q + .10, top, z + .14), 'shell', PALE, .014, skip=('+y', '-y'))
        k.sheet(rect(q - .018, .80, q + .018, top - .15), z + .1412, 'void', INK)
        for v in np.arange(1.0, top - .3, .75):
            k.sheet(rect(q + .045, v, q + .062, v + .30), z + .1412, 'print', SLATE)
        g = q - s * .10
        k.box((min(g, g - s * .03), .70, z - .03), (max(g, g - s * .03), top - .1, z + .03), 'steel', ALLOY, skip=('+y', '-y'))
        k.cbox((q - .16, top - .16, z - .17), (q + .16, top + .10, z + .17), 'graphite', IRON, .012)
        # carriage on the mast
        k.cbox((q - .145, y - .42, z - .185), (q + .145, y + .34, z + .185), 'graphite', IRON_PALE, .014)
        for v in (y - .32, y + .24):
            k.cyl((q, v, z + .185), (q, v, z + .205), .040, 'steel', ALLOY, n=12)
        # hoisting belt
        k.box((q - s * .125 - .012, y + .34, z - .05), (q - s * .125 + .012, top - .16, z + .05), 'seal', RUBBER, only=['+x', '-x', '+z', '-z'])
    # platform with the roller bed
    k.prism_x([(y - .30, z - .62), (y - .30, z + .62), (y - .22, z + .70), (y - .06, z + .70), (y - .06, z - .70), (y - .22, z - .70)], x - 1.40, x + 1.40, 'shell', SLATE, caps=True)
    k.sheet(rect(x - 1.2, y - .16, x + 1.2, y - .13), z + .7012, 'signal', dim(ICE, .8))
    for i in range(5):
        v = z - .55 + i * .275
        k.cyl((x - 1.25, y - .046, v), (x + 1.25, y - .046, v), .044, 'steel', ALLOY, n=12)
    k.block('crane', (x - 1.9, z - .2), (x + 1.9, z + .75), top)


def shutter(k, w, y, top, z=-.34):
    """Roller shutter at height y: guides, slats, the box of the roll."""
    a = w - .05
    p = .165
    n = int((top - .72 - y) / p)
    for i in range(n):
        v = y + .10 + i * p
        k.quad((-a, v, z), (a, v, z), (a, v + p - .016, z), (-a, v + p - .016, z), 'shell', PANEL)
        k.quad((-a, v + p - .016, z), (a, v + p - .016, z), (a, v + p - .008, z - .018), (-a, v + p - .008, z - .018), 'shell', PANEL)
        k.quad((-a, v + p - .008, z - .018), (a, v + p - .008, z - .018), (a, v + p, z), (-a, v + p, z), 'shell', PANEL)
    k.sheet(flipped(rect(-a, y + .1, a, y + .1 + n * p)), z - .03, 'graphite', GRAPHITE)
    k.prism_x([(y - .02, z - .05), (y - .02, z + .03), (y, z + .045), (y + .09, z + .045), (y + .10, z + .03), (y + .10, z - .05)], -a, a, 'alloy', ALLOY, caps=True)
    k.box((-a, y - .045, z - .03), (a, y - .02, z + .015), 'seal', RUBBER, only=['+z', '-y'])
    k.prism_x([(top - .74, z - .40), (top - .74, z + .16), (top - .68, z + .22), (top, z + .22), (top, z - .40)], -a, a, 'graphite', IRON, caps=True)
    for s in (-1, 1):
        q0, q1 = sorted((s * (w - .055), s * (w - .20)))
        k.box((q0, 0, z - .09), (q1, top - .74, z + .09), 'graphite', IRON_PALE, only=['+z', '-z', '+x' if s < 0 else '-x'])
        k.sheet(rect(q0 + .05, 0, q1 - .05, top - .75), z + .0915, 'void', INK)


def carrier(k, x, z, turn):
    """Low driverless carrier with a flat bed."""
    with k.at(x, 0, z, ry=turn):
        L, W = 2.0, 1.24
        o = cut(-L / 2, -W / 2, L / 2, W / 2, .14)
        with k.lying(0, .34):
            k.plate(o, 0, .22, 'shell', PANEL, .016, edge=('shell', PANEL))
            k.plate(offset(o, .10), .012, .012, 'seal', RUBBER, .003)
        for a in (-1, 1):
            for v in (-.62, .62):
                k.cyl((v, .11, a * (W / 2 - .16)), (v, .11, a * (W / 2 - .06)), .105, 'seal', RUBBER, n=18)
            k.box((-L / 2 + .16, .20, a * (W / 2 + .001) - .001), (L / 2 - .16, .222, a * (W / 2 + .001) + .001), 'signal', dim(ICE, .7), only=['+z' if a > 0 else '-z'])
            k.cbox((a * (L / 2 - .06) - .07, .10, -W / 2 + .2), (a * (L / 2 - .06) + .07, .24, W / 2 - .2), 'graphite', GRAPHITE, .012)
        k.block('carrier', (-L / 2, -W / 2), (L / 2, W / 2), .9)
