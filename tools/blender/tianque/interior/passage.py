"""Lining of the passage through the bulkhead: three ribs, two bays of large
panels between them, a continuous grab rail and light in the upper corners."""
from forge import *

DEPTH = .15                      # the fields lie this far behind the ribs
RIBS = [(REAR + .30, -3.72), (-1.52, -1.10), (.70, LOCK_BACK)]
BAYS = [(-3.72, -1.52), (-1.10, .70)]


def rib(k, w0, w1, line=None):
    """A portal frame that runs round wall, corner and ceiling."""
    m = (w0 + w1) / 2
    h = .034
    rows = [(DEPTH + .05, w0), (.05, w0), (0, w0 + .05), (0, m - h - .012), (.014, m - h), (.014, m + h), (0, m + h + .012),
            (0, w1 - .05), (.05, w1), (DEPTH + .05, w1)]
    fins = ['graphite', 'graphite', 'graphite', 'alloy', 'alloy', 'alloy', 'graphite', 'graphite', 'graphite']
    cols = [GRAPHITE, SLATE, GRAPHITE, DARK_ALLOY, DARK_ALLOY, DARK_ALLOY, GRAPHITE, SLATE, GRAPHITE]
    k.moulding(rows, fins, cols)


def rail(k, a, b, y):
    """Grab rail in a groove: something to hold in free fall, and the bumper
    that keeps pallets off the panels."""
    k.pocket(rect(a, y - .085, b, y + .085), -DEPTH, .10, 'graphite', INK, ('graphite', GRAPHITE))
    k.prism_x([(y - .030, -DEPTH - .050), (y - .034, -DEPTH - .030), (y - .022, -DEPTH + .010), (y + .022, -DEPTH + .010),
               (y + .034, -DEPTH - .030), (y + .030, -DEPTH - .050)], a + .05, b - .05, 'alloy', ALLOY, caps=True)
    n = max(2, round((b - a) / .8) + 1)
    for i in range(n):
        x = a + .16 + (b - a - .32) * i / (n - 1)
        k.box((x - .025, y - .022, -DEPTH - .10), (x + .025, y + .022, -DEPTH - .048), 'graphite', GRAPHITE)


def niche(k, x, y, hole):
    """Emergency station: breathing sets behind a clear flap, one ochre
    handle."""
    z = -DEPTH
    k.tray(offset(hole, .004), z, .20, 'graphite', SLATE, lip=.016, lipcol=DARK_ALLOY, floor=('graphite', GRAPHITE))
    for s in (-1, 1):
        cx = x + s * .145
        k.lathe((cx, y - .30, z - .115), (0, 1, 0), [(0, 0), (.058, 0), (.066, .012), (.066, .40), (.052, .44), (.024, .455), (.024, .49), (0, .49)],
                'shell', PALE, n=24)
        for yy in (y - .20, y + .02):
            k.lathe((cx, yy, z - .115), (0, 1, 0), [(.0665, 0), (.071, .002), (.071, .026), (.0665, .028)], 'seal', RUBBER, n=24)
        k.box((cx - .03, y + .19, z - .15), (cx + .03, y + .23, z - .08), 'steel', STEEL)
    k.tube([(x - .145, y + .21, z - .085), (x - .145, y + .30, z - .06), (x, y + .335, z - .05), (x + .145, y + .30, z - .06), (x + .145, y + .21, z - .085)],
           .011, 'seal', RUBBER, n=10, bend=.06)
    k.channel_light(x - .22, y + .405, x + .22, y + .423, z - .02, DAY, 1.6, depth=.012)
    # clear flap with its pull
    k.sheet(offset(hole, .012), z + .004, 'glass', (.02, .025, .03))
    k.plate(rounded(x - .11, y - .43, x + .11, y - .385, .012), z + .022, .018, 'shell', OCHRE, .004)
    k.text('BREATHING SETS', .030, 'print', GREY, x=x + .36, y=y + .05, z=z)


def wall(k, a, b, index):
    z = -DEPTH
    a0, b0 = a + .02, b - .02
    # plinth, set back, with the guide line under the first panel
    k.box((a, 0, z - .10), (b, .24, z - .05), 'graphite', GRAPHITE, only=['+z', '+y'])
    k.channel_light(a0 + .06, .262, b0 - .06, .276, z - .022, ICE, 2.2 * (b - a), depth=.010, gain=.55)
    k.box((a, .24, z - .30), (b, .30, z - .022), 'graphite', INK, only=['+y', '-y'])
    lower = rect(a0, .30, b0, .985)
    k.plate(offset(lower, .005), z, .04, 'shell', SLATE, .008)
    for x in np.linspace(a0 + .10, b0 - .10, 4):
        k.screw(x, .36, z)
    rail(k, a, b, 1.08)
    # main field: one tall panel and one narrow, the joint off centre
    split = b0 - .62 if index else a0 + .62
    cells = [rect(a0, 1.175, split, 3.86), rect(split, 1.175, b0, 3.86)]
    wide = 0 if index else 1
    holes = {}
    wx0, wx1 = cells[wide][0][0], cells[wide][1][0]
    ny = 1.98
    hx = wx1 - .60 if index else wx0 + .60
    hole = rounded(hx - .31, ny - .46, hx + .31, ny + .46, .05)
    if index:
        holes[wide] = [hole]
    k.field(cells, z, .045, 'shell', [PALE, PALE], gap=.012, bevel=.008, holes=holes)
    if index:
        niche(k, hx, ny, hole)
    # shadow joint, then the upper field
    upper = [rect(a0, 3.93, b0, 5.96)]
    lx0, lx1 = (a0 + .30, b0 - .30)
    vent = rounded(lx0, 4.98, lx1, 5.60, .03)
    k.field(upper, z, .045, 'shell', PANEL, gap=.012, bevel=.008, holes={0: [vent]})
    k.louvre(lx0, 4.98, lx1, 5.60, z - .012, pitch=.062, depth=.06, col=GRAPHITE)
    k.sheet(rect(a, .24, b, 6.05), z - .046, 'graphite', INK, [hole] if index else ())
    for x in (a0 + .07, b0 - .07):
        for y in (1.25, 3.79, 4.0, 5.89):
            k.screw(x, y, z)
    if not index:
        k.text('A', 1.12, 'print', GREY, font='light', x=wx1 - .22, y=2.36, z=z, align='r')
        k.text('01', .30, 'print', GREY, font='latin', x=wx1 - .22, y=1.94, z=z, align='r')


def top(k, a, b):
    """Corner and one half of the ceiling. The main light sits in a deep slot
    between two graphite cheeks."""
    a0, b0 = a + .02, b - .02
    with k.corner(DEPTH):
        L = CUT * 1.4142 + DEPTH * .83
        k.sheet(rect(a, -L / 2, b, L / 2), 0, 'graphite', GRAPHITE, [rect(a0 + .10, -.13, b0 - .10, .13)])
        k.pocket(rect(a0 + .10, -.13, b0 - .10, .13), 0, .10, 'shell', PALE, ('shell', PALE))
        k.channel_light(a0 + .14, -.055, b0 - .14, .055, -.094, DAY, 250 * (b - a), depth=.006)
        for x in np.linspace(a0 + .10, b0 - .10, 5)[1:-1]:
            k.box((x - .006, -.13, -.10), (x + .006, .13, -.012), 'graphite', GRAPHITE, only=['+x', '-x', '+z'])
    # half of the ceiling
    with k.overhead(OPEN_Y + DEPTH):
        edge = OPEN_U - CUT + .02
        k.field([rect(1.02, a0, edge, b0)], 0, .045, 'shell', PANEL, gap=.012, bevel=.008)
        k.louvre(.06, a0, .96, b0, -.03, pitch=.10, depth=.08, col=GRAPHITE)
        k.sheet(rect(0, a, edge + .1, b), -.13, 'graphite', INK)


def rear(k):
    """The collar that closes the lining on the flight deck side."""
    w = REAR
    face = [(.74, w - .02), (.72, w - .04), (.13, w - .04), (.10, w - .02), (.10, w + .05), (.055, w + .05), (.055, w + .02), (.02, w), (0, w + .02), (0, RIBS[0][0])]
    lamp = tuple(c * .5 for c in ICE)
    k.moulding(face, ['alloy', 'shell', 'alloy', 'graphite', 'lamp', 'graphite', 'alloy', 'alloy', 'graphite'],
               [DARK_ALLOY, PANEL, DARK_ALLOY, INK, lamp, INK, DARK_ALLOY, DARK_ALLOY, GRAPHITE])
    k.moulding([(.74, w + .55), (.74, w - .02)], 'graphite', GRAPHITE)
    for s in (None, 'x'):
        with k.at(mirror=s):
            with k.frame((0, 0, w - .04), (-1, 0, 0), (0, 1, 0)):
                # open joints cut the collar into plates that can be lifted off
                for y in (.32, 2.70, 5.40):
                    k.box((-OPEN_U - .73, y - .006, -.02), (-OPEN_U - .12, y + .006, .0015), 'graphite', INK, only=['+z'])
                for y in (.62, 2.40, 3.0, 5.10):
                    k.screw(-OPEN_U - .20, y, 0)
                    k.screw(-OPEN_U - .65, y, 0)
                k.text('A / 01', .16, 'print', WHITE, font='latin', x=-OPEN_U - .42, y=1.72, align='c')


def build(k):
    with k.gate():
        rear(k)
        for a, b in RIBS:
            rib(k, a, b)
        for side in (None, 'x'):
            with k.at(mirror=side):
                for i, (a, b) in enumerate(BAYS):
                    with k.face_right(OPEN_U):
                        wall(k, a, b, i)
                    top(k, a, b)
