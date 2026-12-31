"""Head of the gate: the portal ring round the opening above the two lock
columns, and the beam that carries the name of the deck."""
from forge import *


def build(k):
    with k.gate():
        head(k)
        beam(k)


def head(k):
    """Reveal of the opening between the lock columns, from LOCK_BACK to
    FRONT: seal, leaf slot, splayed front."""
    s, t = 2.02, 2.28
    rows = [(.05, LOCK_BACK), (0, LOCK_BACK + .05), (0, s - .10), (.018, s - .09), (.018, s - .02), (0, s - .01), (0, s), (.42, s)]
    # (dark edges: a bright one a centimetre wide glitters from across the stores)
    fins = ['graphite', 'graphite', 'seal', 'seal', 'seal', 'graphite', 'graphite']
    cols = [SLATE, GRAPHITE, RUBBER, RUBBER, RUBBER, IRON, INK]
    k.moulding(rows, fins, cols, 'top')
    rows = [(.42, t), (0, t), (0, t + .01), (.018, t + .02), (.018, t + .09), (0, t + .10), (0, FRONT - .30), (.02, FRONT - .28), (.02, FRONT - .22),
            (0, FRONT - .20), (0, FRONT - .16), (.16, FRONT)]
    fins = ['graphite', 'graphite', 'seal', 'seal', 'seal', 'graphite', 'lamp', 'lamp', 'lamp', 'graphite', 'graphite']
    lamp = RIM
    cols = [INK, IRON, RUBBER, RUBBER, RUBBER, GRAPHITE, INK, lamp, INK, GRAPHITE, SLATE]
    fins[6] = fins[8] = 'graphite'
    k.moulding(rows, fins, cols, 'top')
    k.moulding([(.42, s), (.42, t)], 'void', INK, 'top')
    with k.overhead(OPEN_Y + .02, FRONT - .25):
        k.light('area', (0, 0, .02), (0, 0, 1), ICE, 90, size=7.2, size_y=.06, spread=math.radians(170))


# ---- the front over the opening. It is first seen from eighteen metres, where
# a pixel is two centimetres: joints, steps and chamfers here are sized for that.
CAST = .62                       # width of the castings round the opening
PROUD = FRONT + .12              # their face
TOWER = RING_U - 1.26            # inner edge of the posts either side
BAY0, BAY1 = OPEN_Y + .16 + CAST + .05, 9.02    # the drive bay over the castings
DEEP = 2.46                      # its back wall
JOINT, EASE = .034, .030


def beam(k):
    # closes the gaps between the parts, clear of the opening
    o = opening(.40)
    k.sheet([(RING_U, 6.1), (RING_U, 10.9), (-RING_U, 10.9), (-RING_U, 6.1), (-o[2][0], 6.1), o[5], o[4], o[3], o[2], (o[2][0], 6.1)], DEEP - .02, 'graphite', INK)
    castings(k)
    for side in (None, 'x'):
        with k.at(mirror=side):
            tower(k)
    bay(k)
    drive(k)
    cornice(k)
    lamps(k)


def castings(k):
    """The ring that takes the load of the closed leaves, in five pieces."""
    i, o = opening(.16), opening(.16 + CAST)
    (a, c), (b, h) = i[2], i[3]
    (oa, oc), (ob, oh) = o[2], o[3]
    corner = [(a, 6.115), (oa, 6.115), (oa, oc), (ob, oh), (b, h), (a, c)]
    for side in (None, 'x'):
        with k.at(mirror=side):
            k.plate(offset(corner, JOINT / 2), PROUD, .40, 'shell', PANEL, EASE, edge=('graphite', IRON))
            # a wedge plate let into the corner takes the thrust
            mx, my = (a + b + oa + ob) / 4, (c + h + oc + oh) / 4
            with k.frame((mx, my, PROUD), (1, -1, 0), (1, 1, 0)):
                wedge = [(-.50, -.15), (.50, -.15), (.36, .16), (-.36, .16)]
                k.plate(wedge, .030, .05, 'shell', SLATE, .018)
                k.sheet(rect(-.26, -.012, .26, .012), .0305, 'graphite', INK)
                for x in (-.36, .36):
                    k.screw(x, -.06, .030, .024)
    x1 = 1.52
    for s in (None, 'x'):
        with k.at(mirror=s):
            k.plate(offset([(x1, h), (b, h), (ob, oh), (x1, oh)], JOINT / 2), PROUD, .40, 'shell', PANEL, EASE, edge=('graphite', IRON))
            for x in (x1 + .20, b - .16):
                for y in (h + .13, oh - .13):
                    k.screw(x, y, PROUD, .024)
    k.plate(offset(rect(-x1, h, x1, oh), JOINT / 2), PROUD + .05, .45, 'shell', PALE, EASE, edge=('graphite', IRON))
    # the name of the deck, printed once
    y = (h + oh) / 2
    k.text('A01', .36, 'print', GRAPHITE, font='latin', align='l', x=-1.30, y=y - .128, z=PROUD + .05)
    k.text('FLIGHT DECK', .185, 'print', GRAPHITE, font='light', align='l', x=-.30, y=y - .005, z=PROUD + .05, spacing=1.08)
    k.text('TIANQUE  /  RHEA ORBIT', .090, 'print', GRAPHITE, font='light', align='l', x=-.295, y=y - .125, z=PROUD + .05, spacing=1.12)


def bolt(k, x, y, z, r):
    """Hexagon head on a washer."""
    k.lathe((x, y, z), (0, 0, 1), [(r * 1.5, 0), (r * 1.5, r * .22), (r * 1.4, r * .3), (0, r * .3)], 'alloy', DARK_ALLOY, n=20)
    k.lathe((x, y, z + r * .3), (0, 0, 1), [(r, 0), (r, r * .62), (r * .84, r * .78), (0, r * .78)], 'steel', ALLOY, n=6)


def tower(k):
    """The post beside the opening, from the hood of the lock to the ceiling."""
    a, b, z = TOWER, RING_U, FRONT
    k.box((a, 6.115, WALL - .4), (b, 10.95, z - .20), 'graphite', IRON, only=['+z', '+x', '-x'])
    # two flanges run up its edges
    for x0, x1 in ((a, a + .15), (b - .15, b)):
        k.cbox((x0, 6.13, z - .30), (x1, 10.95, z + .02), 'graphite', IRON_PALE, .022, skip=('-z', '+y'))
    p, q = a + .19, b - .19
    # lower plate, set between the flanges
    k.plate(cut(p, 6.17, q, 7.62, .16, '0011'), z - .06, .14, 'shell', PANEL, EASE, edge=('graphite', INK))
    k.plate(cut(p + .13, 6.98, q - .13, 7.46, .07), z - .045, .02, 'graphite', IRON_PALE, .010, [rect(p + .19, 7.05, q - .19, 7.39)])
    k.louvre(p + .19, 7.05, q - .19, 7.39, z - .05, pitch=.085, depth=.06, col=GRAPHITE, blade=.012)
    # the shoe where the drive bay is hung
    k.cbox((a - .10, 7.72, z - .25), (b + .03, 8.34, z + .11), 'graphite', IRON_PALE, .045, skip=('-z',))
    k.box((a - .10, 8.02, z + .10), (b + .03, 8.05, z + .1105), 'graphite', INK, only=['+z'])
    for x in (a + .06, b - .13):
        for y in (7.86, 8.20):
            bolt(k, x, y, z + .11, .028)
    # upper plate and the run of pipes that climbs in the open part
    k.plate(cut(p, 8.44, q, 9.50, .16, '1100'), z - .06, .14, 'shell', SLATE, EASE, edge=('graphite', INK))
    for i in range(4):
        x = p + .13 + i * (q - p - .26) / 3
        k.cyl((x, 9.5, z - .11), (x, 10.95, z - .11), .050, 'alloy', DARK_ALLOY if i % 2 else IRON_PALE, n=14, caps=(False, False))
    for y in (9.72, 10.30):
        k.cbox((p, y, z - .19), (q, y + .09, z - .03), 'graphite', IRON_PALE, .015, skip=('-z',))


def bay(k):
    """The open bay over the castings that holds the drive of the leaves."""
    a = TOWER - .02
    y0, y1 = BAY0, BAY1
    k.box((-a, y0 - .04, DEEP - .3), (a, y0, FRONT - .02), 'graphite', IRON, only=['+y', '+z'])
    # back wall in dark plates between stiffeners
    n = 8
    w = 2 * a / n
    k.field([rect(-a + w * i, y0, -a + w * (i + 1), y1) for i in range(n)], DEEP + .05, .05, 'graphite', IRON, gap=.05, bevel=.02)
    # four frames stand across it, in line with the joints of the castings
    for x in (-3.77, -1.52, 1.52, 3.77):
        k.cbox((x - .10, y0 - .02, DEEP), (x + .10, y1 + .02, FRONT + .04), 'graphite', IRON_PALE, .025, skip=('-z',))
        k.sheet(cut(x - .045, y0 + .16, x + .045, y1 - .16, .03), FRONT + .0405, 'graphite', INK)
    # hidden under the cornice: the light on the machinery
    with k.overhead(y1 - .004, FRONT - .13):
        for x0, x1 in ((-a + .1, -3.90), (-3.64, -1.65), (-1.39, 1.39), (1.65, 3.64), (3.90, a - .1)):
            k.channel_light(x0, -.035, x1, .035, 0, DAY, 30 * (x1 - x0), depth=.02)


def drive(k):
    """One gearbox in the middle, a cylinder to each leaf, the rack they share."""
    y, z = 8.33, 2.93
    # rail with its rack along the top of the bay
    k.cbox((-TOWER, 8.70, z - .17), (TOWER, 8.84, z + .10), 'graphite', IRON, .015)
    k.box((-TOWER, 8.67, z - .04), (TOWER, 8.70, z + .09), 'steel', DARK_ALLOY, only=['+z', '-y'])
    n = 58
    for i in range(n):
        x = -TOWER + 2 * TOWER * (i + .5) / n
        k.box((x - .045, 8.60, z - .03), (x + .045, 8.67, z + .075), 'steel', DARK_ALLOY, only=['+z', '+x', '-x', '-y'])
    # gearbox: a ribbed casting, its cover off the middle, the brake beside it
    k.cbox((-.70, 7.93, z - .34), (.70, 8.56, z + .12), 'graphite', IRON, .05)
    k.plate(cut(-.60, 8.00, .16, 8.50, .10), z + .20, .10, 'shell', SLATE, .022)
    k.plate(cut(-.48, 8.10, .04, 8.40, .06), z + .215, .02, 'graphite', IRON_PALE, .010)
    for x in (-.52, .08):
        for v in (8.06, 8.44):
            k.screw(x, v, z + .20, .020)
    for q in range(6):
        k.cbox((.24 + q * .068, 8.00, z + .10), (.268 + q * .068, 8.50, z + .24), 'graphite', IRON_PALE, .008, skip=('-z',))
    k.sheet(rect(-.44, 8.33, -.30, 8.35), z + .2155, 'signal', GREEN)
    for s in (None, 'x'):
        with k.at(mirror=s):
            cylinder(k, y - .06, z)
    # feed lines along the foot of the bay
    for v, w, r, col in ((7.93, 3.12, .034, ALLOY), (7.93, 3.03, .034, DARK_ALLOY), (7.95, 2.70, .055, DARK_ALLOY)):
        k.cyl((-TOWER, v, w), (TOWER, v, w), r, 'alloy', col, n=12, caps=(False, False))
    for i in range(12):
        x = -4.95 + .9 * i
        k.cbox((x - .035, BAY0, 2.97), (x + .035, 7.99, 3.18), 'graphite', IRON_PALE, .01, skip=('-y',))


def cylinder(k, y, z):
    k.cyl((.78, y, z), (3.02, y, z), .150, 'graphite', IRON_PALE, n=36, caps=(False, False))
    for x0, x1, r in ((.70, .86, .185), (1.86, 1.92, .162), (2.92, 3.08, .185), (3.08, 3.16, .12)):
        k.cyl((x0, y, z), (x1, y, z), r, 'graphite' if r > .15 else 'steel', IRON if r > .15 else ALLOY, n=36)
    k.cyl((3.16, y, z), (5.02, y, z), .072, 'steel', STEEL, n=28, caps=(False, False))
    # saddles, and the fork on the end of the rod that takes the rack along
    for x in (1.16, 2.62):
        k.cbox((x - .07, BAY0, z - .24), (x + .07, y + .02, z + .23), 'graphite', IRON_PALE, .02, skip=('-y',))
        k.cyl((x - .05, y, z), (x + .05, y, z), .195, 'graphite', IRON_PALE, n=36)
    k.cbox((4.72, y - .15, z - .13), (5.08, y + .15, z + .15), 'graphite', IRON_PALE, .03)
    k.cbox((4.80, y + .10, z - .09), (5.00, 8.66, z + .11), 'graphite', IRON_PALE, .02)
    k.lathe((4.90, y, z + .15), (0, 0, 1), [(.075, 0), (.075, .03), (.06, .045), (0, .045)], 'steel', STEEL, n=24)
    # pressure lines from the feed to both ends of the barrel
    for x in (.95, 2.84):
        k.cyl((x, 7.93, z + .17), (x, y, z + .17), .024, 'seal', RUBBER, n=10, caps=(False, False))
        k.cbox((x - .05, y - .05, z + .10), (x + .05, y + .05, z + .21), 'alloy', ALLOY, .012)


def cornice(k):
    """The beam that closes the bay: heavy plates that lean out over it."""
    a = TOWER - .02
    y0, y1, top = BAY1, 9.66, 10.95
    k.prism_x([(y0, DEEP), (y0, FRONT + .10), (y0 + .06, FRONT + .16), (y0 + .10, FRONT + .16), (y1, FRONT + .02), (y1, DEEP)], -a, a, 'graphite', IRON, caps=True)
    lean = math.degrees(math.atan2(.14, y1 - y0 - .10))
    length = math.hypot(.14, y1 - y0 - .10)
    xs = [-a, -3.77, -1.52, 1.52, 3.77, a]
    with k.pitched(0, y0 + .10, FRONT + .16, lean):
        k.field([rect(p, .03, q, length - .02) for p, q in zip(xs, xs[1:])], .05, .05, 'shell', SLATE, gap=JOINT + .01, bevel=EASE)
        for p, q in zip(xs, xs[1:]):
            for x in (p + .14, q - .14):
                k.screw(x, length / 2, .05, .022)
    # over it, up to the ceiling: return air behind fins, then the back wall
    k.box((-a, y1, DEEP), (a, top, DEEP + .02), 'graphite', IRON, only=['+z'])
    for p, q in zip(xs, xs[1:]):
        k.plate(rect(p + .06, y1 + .10, q - .06, y1 + .62), DEEP + .42, .40, 'graphite', IRON_PALE, .02, [rect(p + .16, y1 + .19, q - .16, y1 + .53)])
        k.louvre(p + .16, y1 + .19, q - .16, y1 + .53, DEEP + .40, pitch=.085, depth=.07, col=IRON, blade=.012)


def lamps(k):
    # A lamp bar under the first girder. It washes the front and throws a pool
    # of light on the floor before it.
    y, w = 9.22, 5.72
    k.prism_x([(y - .06, w - .10), (y - .075, w - .06), (y - .075, w + .10), (y + .05, w + .14), (y + .09, w + .06), (y + .06, w - .08)], -5.4, 5.4, 'graphite', GRAPHITE, caps=True)
    for x in (-4.6, 0, 4.6):
        k.cbox((x - .16, y + .02, w - .05), (x + .16, y + .19, w + .10), 'graphite', IRON_PALE, .015)
    with k.overhead(y - .078, w + .02):
        k.channel_light(-5.3, -.045, 5.3, .045, 0, DAY, 640, depth=.012)
    k.light('area', (0, y - .12, w - .14), (0, -.52, -.85), DAY, 450, size=10.6, size_y=.08, spread=math.radians(150))
