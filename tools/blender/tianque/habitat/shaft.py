"""The trunk the car goes down in: eight metres by nine, with the lift on one side of it
and everything else the ring lives on at the other. In lengths of six metres that follow
on from each other: one shut in, one that is nothing but frames, with the sky between them.

Seven metres go by in a second. Whatever repeats more often than every metre and a half
only flickers, so the rails are smooth and things near the car are few; what there is to
look at stands far off and goes by slowly. Every face is drawn towards the car.

Foot of a length at y = 0. X to the right of who looks out of the car, Z towards the car,
nought at the near side of the trunk (k.behind).
"""
from hall import COOL_WHITE, IRON_
from joinery import *

NEAR, FAR, HALF = SHAFT
DEEP = NEAR - FAR                          # how far the far wall is
L, RING = MODULE, 5.2                      # a length, and the height of the frame in it that carries the light
CUT = 1.15                                 # the far corners are cut off
FRAME, TALL = .46, .44                     # how far a frame stands in, how tall it is
RAIL = 1.235                               # the car's rails, either side of the glass
MAINS = (-3.02, -1.66)                     # where the pipes run, on the left of the far wall
WALLS = (.118, .124, .130)
PLATE = (.172, .179, .186)
CAST = (.088, .092, .097)
WARM_WHITE = (1, .80, .55)


def build(k):
    for name, part in (('ShaftShut', shut), ('ShaftOpen', open_)):
        k.group = name
        with k.behind(NEAR):
            part(k)
            # the lengths above and below are lit as well
            with k.lit('Shaft.ring'):
                for d in (-2 * L, -L, 0, L):
                    light(k, RING + d, 1 if name == 'ShaftShut' else .5)


def line(d=0.0):
    """Inner line of the trunk, from the near end of its left side round to that of the right, `d` in from the walls. (x, z)"""
    h, b, c = HALF - d, -DEEP + d, CUT + d * .586 * -1 + d
    c = CUT - .414 * d
    return [(-h, .25), (-h, b + c), (-h + c, b), (h - c, b), (h, b + c), (h, .25)]


def hoop(k, rows, fin, cols, skip=()):
    """Carry a section (d, y) round the three walls. A number for a colour: that strip burns."""
    for (d0, y0), (d1, y1), col in zip(rows, rows[1:], cols):
        p, q = line(d0), line(d1)
        lamp = isinstance(col, float)
        faces = [(6 + j, 7 + j, 1 + j, j) for j in range(5) if j not in skip]
        k.mesh([(x, y0, z) for x, z in p] + [(x, y1, z) for x, z in q], [f[::-1] for f in faces], 'lamp' if lamp else fin, tuple(v * col for v in COOL_WHITE) if lamp else col)


def light(k, y, strength):
    p = line(FRAME - .10)
    for (x0, z0), (x1, z1), w in zip(p, p[1:], (64, 24, 84, 24, 64)):
        m, n = np.array([(x0 + x1) / 2, y - TALL / 2 - .020, (z0 + z1) / 2]), np.array([x1 - x0, 0, z1 - z0])
        long = float(np.linalg.norm(n)); n /= long
        k.lights.append(dict(kind='area', pos=k.world(m), aim=k.world_dir((-n[2] * .35, -1, n[0] * .35)), across=k.world_dir(n), colour=COOL_WHITE, power=w * strength, size=long - .1, size_y=.07,
                             spread=math.radians(165), group='Shaft.ring', blend=.3))


def frame(k, fin, col, edge):
    """The ring that holds the trunk together: a box of plate with a flange above and below, and the light under it."""
    y0, y1, t = RING - TALL / 2, RING + TALL / 2, FRAME
    with k.whole():
        hoop(k, [(0, y1 + .10), (.06, y1 + .10), (.06, y1 + .012), (t - .012, y1 + .012), (t, y1), (t, y1 - .065), (t - .09, y1 - .085), (t - .09, y0 + .085), (t, y0 + .065), (t, y0), (t - .012, y0 - .012),
                 (t - .05, y0 - .012), (t - .055, y0 + .012), (t - .145, y0 + .012), (t - .15, y0 - .012), (.06, y0 - .012), (.06, y0 - .10), (0, y0 - .10)],
             fin, [col, edge, col, edge, col, col, CAST, col, col, edge, col, INK, .95, INK, col, edge, col])


def rails(k, fin, col):
    """What the car runs on: a post with a ground steel edge, held at every frame by an arm from the wall."""
    for s in (-1, 1):
        x = s * RAIL
        k.box((x - .075, 0, -.30), (x + .075, L, -.14), fin, col, only=['+z', '+x', '-x'])
        k.box((x - .010, 0, -.14), (x + .010, L, -.045), 'steel' if fin != 'hull' else fin, tuple(v * .62 for v in STEEL), only=['+z', '+x', '-x'])
        k.box((x - .045, 0, -.14), (x + .045, L, -.128), fin, tuple(v * .7 for v in col), only=['+z'])
        # the arm: a tapered web between two flanges
        y = RING
        a, b = sorted((s * (RAIL + .070), s * (HALF - FRAME + .02)))
        for d in (-.13, .13):
            k.slab((a, y + d - .014, -.34), (b, y + d + .014, -.10), fin, col, .006)
        k.box((a, y - .12, -.235), (b, y + .12, -.205), fin, tuple(v * .8 for v in col), only=['+z'])
        k.slab((x - .125, y - .21, -.33), (x + .125, y + .21, -.125), fin, col, .018)
        for d in (-.15, .15):
            for e in (-.085, .085):
                k.turned((x + e, y + d, -.125), [(.019, 0), (.019, .010), (.016, .014), (0, .014)], 'steel' if fin != 'hull' else fin, GUN, 6, (0, 0, 1))


def mains(k, fin):
    """Water there and back, air, and the power of the ring. They hang in one cradle at every frame."""
    a, b = MAINS
    z = -DEEP + .62
    run = ((a + .27, .235, (.205, .212, .218)), (a + .80, .235, (.205, .212, .218)), (b - .02, .150, (.255, .120, .046)))
    for x, r, col in run:
        k.rope([(x, 0, z), (x, L, z)], r, fin, col, 28)
        # where two lengths are bolted together
        y = 2.10 if r > .2 else 2.55
        for d in (-.032, .032):
            k.turned((x, y + d - .030, z), [(r, 0), (r + .070, 0), (r + .075, .005), (r + .075, .052), (r + .070, .057), (r, .057)], fin, CAST, 36)
        if r > .2:
            k.rope([(x, y + .55, z), (x, y + .72, z)], r + .0045, fin, (.300, .300, .290), 28)
    y = RING + TALL / 2 + .26
    k.slab((a - .10, y - .07, z - .50), (b + .26, y + .07, z + .05), fin, CAST, .012)
    for x, r, _ in run:
        k.turned((x, y - .075, z), [(r + .002, 0), (r + .055, 0), (r + .060, .006), (r + .060, .144), (r + .055, .150), (r + .002, .150)], fin, IRON_, 36)
    # the bars of the power line in their closed duct
    x = b + .56
    k.slab((x - .17, 0, -DEEP + .30), (x + .17, L, -DEEP + .62), fin, (.130, .134, .138), .012, skip=('+y', '-y'))
    for y in (1.05, 4.05):
        k.slab((x - .20, y - .16, -DEEP + .28), (x + .20, y + .16, -DEEP + .655), fin, CAST, .012)


def shut(k):
    with k.whole():
        hoop(k, [(-.20, 0), (-.20, L)], 'dark', [INK])
    plates(k)
    frame(k, 'dark', IRON_, (.150, .152, .152))
    rails(k, 'dark', CAST)
    mains(k, 'panel')
    walkway(k)


def plates(k):
    """Cladding between the frames: big sheets, a hand's breadth of shadow between them."""
    y0, y1 = RING + TALL / 2 + .16 - L, RING - TALL / 2 - .16
    spans = [(y0, y1)]
    # of every length the part under its frame and the part over it
    parts = [(0, y1), (RING + TALL / 2 + .16, L)]
    p = line(0)
    for j, ((x0, z0), (x1, z1)) in enumerate(zip(p, p[1:])):
        n = np.array([x1 - x0, 0, z1 - z0]); long = float(np.linalg.norm(n)); n /= long
        # Z of this frame looks into the trunk
        with k.frame((x0, 0, z0), n, (0, 1, 0)):
            cols = {0: [(0, .52), (.52, 1)], 1: [(0, 1)], 2: [(0, .46), (.46, 1)], 3: [(0, 1)], 4: [(0, .48), (.48, 1)]}[j]
            for i, (a, b) in enumerate(cols):
                a, b = a * long + .07, b * long - .07
                if j == 2 and i == 0:                         # behind the pipes it is open to the structure
                    k.sheet(rect(a, 0, b, L), -.13, 'dark', CAST)
                    for y in (1.25, 3.10):
                        k.slab((a, y - .07, -.13), (b, y + .07, .02), 'dark', IRON_, .010)
                    continue
                for (c, d) in parts:
                    whole = c > 0
                    with k.along('y'):
                        k.plate(rect(a, c if whole else 0, b, d), 0, .16, 'panel', PLATE if (j + i) % 2 else WALLS, .016, edge=('dark', INK))
                    if not whole:
                        # the plate is pressed: a shallow field in it, and the bolts along its foot
                        m = rect(a + .22, .62, b - .22, d - .40)
                        if b - a > 1.2:
                            k.plate(fillet(m, .10, 4), .022, .022, 'panel', WALLS if (j + i) % 2 else PLATE, .012)
                            for x in np.linspace(a + .16, b - .16, 4):
                                k.turned((x, d - .17, 0), [(.030, 0), (.030, .016), (.024, .022), (0, .022)], 'dark', CAST, 6, (0, 0, 1))


def walkway(k):
    """A landing for whoever looks after all this, with its door, on the right of the far wall: one sees how big it is."""
    y, x0, x1 = .30, -.10, HALF - CUT + .35
    z = -DEEP
    k.slab((x0, y - .09, z), (x1, y, z + 1.18), 'dark', IRON_, .010)
    k.box((x0 + .05, y - .20, z + 1.02), (x1 - .05, y - .09, z + 1.12), 'dark', CAST, only=['+z', '-y'])
    for x in (x0 + .25, x1 - .55):                            # brackets
        k.poly([(x, y - .09, z), (x, y - .78, z), (x, y - .09, z + .98)], 'dark', CAST)
        k.poly([(x + .05, y - .09, z + .98), (x + .05, y - .78, z), (x + .05, y - .09, z)], 'dark', CAST)
        k.quad((x, y - .78, z), (x + .05, y - .78, z), (x + .05, y - .09, z + .98), (x, y - .09, z + .98), 'dark', IRON_)
    # railing
    for x in np.linspace(x0 + .04, x1 - .04, 4):
        k.rope([(x, y, z + 1.13), (x, y + 1.06, z + 1.13)], .020, 'dark', (.190, .190, .184), 10)
    for h, r in ((1.06, .024), (.56, .013)):
        k.rope([(x0 + .04, y + h, z + .03), (x0 + .04, y + h, z + 1.13), (x1 - .04, y + h, z + 1.13)], r, 'dark', (.300, .292, .268) if h > 1 else IRON_, 12, .07)
    k.slab((x0, y, z + 1.145), (x1, y + .11, z + 1.160), 'dark', IRON_, .004)
    # the door, ajar with light: somebody works here
    c = .95
    frame_ = fillet([(c - .62, y), (c + .62, y), (c + .62, y + 2.10), (c + .42, y + 2.30), (c - .42, y + 2.30), (c - .62, y + 2.10)], [0, 0, .03, .03, .03, .03], 3)
    k.plate(frame_, z + .10, .12, 'dark', CAST, .014, [offset(frame_, .13)])
    k.plate(offset(frame_, .125), z + .035, .03, 'panel', (.235, .232, .222), .006)
    with k.lit('Shaft.ring'):
        k.slab((c - .30, y + 2.36, z), (c + .30, y + 2.42, z + .17), 'dark', CAST, .006)
        k.box((c - .26, y + 2.358, z + .05), (c + .26, y + 2.359, z + .14), 'lamp', tuple(v * .8 for v in WARM_WHITE), only=['-y'])
        k.light('area', (c, y + 2.34, z + .11), (0, -1, .25), WARM_WHITE, 26, size=.5, size_y=.08, spread=math.radians(160), group='Shaft.ring')
    k.text('%s' % 'T1', .34, 'print', GREY, font='light', align='l', x=c + .95, y=y + 1.45, z=z + .024)


def open_(k):
    """Nothing but what carries: four posts, the frames, ties across the corners. The mains go on."""
    hull, pale = (.120, .124, .130), (.185, .188, .192)
    frame(k, 'hull', hull, pale)
    rails(k, 'hull', hull)
    mains(k, 'hull')
    h, b = HALF, -DEEP
    for x, z in ((-h + CUT, b), (h - CUT, b), (-h, b + CUT), (h, b + CUT), (-h, -2.6), (h, -2.6)):
        k.slab((x - .17, 0, z - .17), (x + .17, L, z + .17), 'hull', hull, .030, skip=('+y', '-y'))
        k.slab((x - .215, 2.05, z - .215), (x + .215, 2.55, z + .215), 'hull', pale, .024)
    # ties
    y0, y1 = RING + TALL / 2 - L, RING - TALL / 2
    for s in (-1, 1):
        for p, q in (((s * (h - .1), y0, b + CUT), (s * (h - .1), y1, -2.6)), ((s * (h - .1), y1, b + CUT), (s * (h - .1), y0, -2.6))):
            cable(k, p, q)
    for p, q in (((h - CUT, y0, b + .1), (-.9, y1, b + .1)), ((h - CUT, y1, b + .1), (-.9, y0, b + .1))):
        cable(k, p, q)


def cable(k, p, q):
    """A tie as far as it lies in this length; the next one goes on with it."""
    p, q = np.array(p, float), np.array(q, float)
    if p[1] > q[1]:
        p, q = q, p
    way = (q - p) / (q[1] - p[1])
    for lift in (0, L):
        a, b = p + [0, lift, 0], q + [0, lift, 0]
        lo, hi = max(0, a[1]), min(L, b[1])
        if hi - lo > .05:
            k.rope([tuple(a + way * (lo - a[1])), tuple(a + way * (hi - a[1]))], .034, 'hull', (.150, .153, .158), 12)
