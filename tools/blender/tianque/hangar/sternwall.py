"""The wall with the pressure gate: what the pilot sees behind him, and where he comes out on
foot. The bays of the side walls go on round the corner, each storey at its own height: freight
doors on the floor, the crew's gallery, the ledge with its light, the tall fields. Between the
two middle ribs stands the gate in one deep casting, and over it, across the whole bay, the
bridge the deck is run from.
"""
from deckplan import *
from portals import CAST, DEEP, EDGE, eight, lamps, lock, sweep
import bay_parts as parts
import vault
import wall

FACE = AFT_FACE
MID = 13.3                                       # half the bay of the gate, rib to rib
PIERS = (MID + HALF, 39.3)
SIDE = 60.7                                      # where the gallery of the side wall comes in
BAYS_AFT = ((PIERS[0] + HALF, PIERS[1] - HALF), (PIERS[1] + HALF, SIDE))
UPRIGHT = [(60.0, 0.0), (60.0, 13.6), (60.0, 50.5)]
FOOT = SHELL[1][1]                               # where the tall fields begin
GATE = (OPEN_U, OPEN_Y, CUT)


def build(k):
    with k.deck():
        portal(k)
        bridge(k)
        brow(k)
        head(k)
        for s in (1, -1):
            # as in `flank`: the wall lies 62 behind the nought
            with k.at(0, 0, FACE + wall.WALL, mirror=None if s > 0 else 'x'):
                for i, x in enumerate(PIERS):
                    vault.rib(k, x, 7 + i, s, UPRIGHT, shoe=False)
                    plinth(k, x)
                for i, (a, b) in enumerate(BAYS_AFT):
                    wall.gallery(k, a, b, i, s)
                    wall.ledge(k, a, b, i, aim=-.10, watts=1900)
                    with k.at(0, FOOT, -wall.WALL):
                        vault.fields(k, a, b, i + 1, s, 47.8 - FOOT, edge=(lambda p: INSIDE[0]((p[0], p[1] + FOOT))) if i else None)
                    storey(k, a, b, i, s)
                corner(k)


def portal(k):
    """The gate's casting, two metres deep. Its throat is lit from behind the inner lip."""
    z = FACE
    rows = [(.72, -179.6), (.72, -179.2), (1.10, z + .30), (1.10, z + .46), (1.42, z + .48), (1.42, z + .74), (1.24, z + .76), (1.24, z + .90), (1.30, z + .98), (2.05, z + 1.92), (2.12, z + 1.96), (2.34, z + 1.96), (2.37, z + 1.93), (2.37, z + 1.80), (2.45, z + 1.80), (2.45, z + 1.93), (2.48, z + 1.96), (3.55, z + 1.96), (3.66, z + 1.85), (3.66, z - .2)]
    cols = [INK, IRON_PALE, EDGE, DEEP, None, DEEP, EDGE, EDGE, CAST, EDGE, IRON, EDGE, DEEP, DEEP, DEEP, EDGE, IRON, EDGE, CAST]
    for a, b, c in zip(rows, rows[1:], cols):        # seen from inside the opening: the section runs towards the eye
        if c:
            p, q = eight(GATE, a[0]), eight(GATE, b[0])
            k.mesh([(x, y, a[1]) for x, y in p] + [(x, y, b[1]) for x, y in q], [(j, j + 1, 7 + j, 6 + j) for j in range(5)], 'graphite', c)
    p = eight(GATE, 1.42)
    k.mesh([(x, y, rows[4][1]) for x, y in p] + [(x, y, rows[5][1]) for x, y in p], [(j, j + 1, 7 + j, 6 + j) for j in range(5)], 'lamp', tuple(c * .55 for c in DAY))
    lamps(k, GATE, 1.34, z + .61, (-.9, .55), DAY, 62, .08)
    # the floor in it: from the last plate of the gate to the first of the deck
    with k.lying():
        a = OPEN_U + 2.0
        k.sheet(rect(-a, -FACE - 1.9, a, 179.42), 0, 'graphite', GRAPHITE)
        k.plate(rect(-a, 176.10, a, 179.24), .003, .003, 'tread', DARK_ALLOY, .002)
    # where the casting is made of parts, and bolted down
    f = z + 1.962
    for s in (-1, 1):
        for y in (2.2, 4.6):
            q = sorted((s * (OPEN_U + 2.50), s * (OPEN_U + 3.54)))
            k.box((q[0], y - .012, f - .01), (q[1], y + .012, f), 'graphite', INK, only=['+z'])
        for y in (1.1, 3.4, 5.8):
            k.lathe((s * (OPEN_U + 3.02), y, f - .002), (0, 0, 1), [(.15, 0), (.15, .03), (.13, .045), (.08, .045), (.07, .025), (0, .025)], 'alloy', DARK_ALLOY, n=24)
    k.text('A01', .74, 'print', (.330, .342, .352), font='latin', align='l', x=-4.2, y=OPEN_Y + 2.66, z=f)
    k.text('STORES  /  DISPATCH', .34, 'print', (.330, .342, .352), font='light', align='l', x=-2.2, y=OPEN_Y + 2.84, z=f, spacing=1.08)
    # either side of it, up to the ribs
    k.sheet(rect(-MID, 0, MID, 14), z - .3, 'graphite', INK, [eight(GATE, 3.2)[::-1]])
    for s in (None, 'x'):
        with k.at(mirror=s):
            g = [p for p in eight(GATE, 3.68) if p[0] > 0]                     # top right, shoulder, foot
            k.plate([(g[2][0], 0), (MID - .03, 0), (MID - .03, 11.2), (g[0][0], 11.2), g[0], g[1]], z, .3, 'shell', PANEL, .03)
            k.plate(cut(9.1, 1.0, MID - .9, 7.6, .45), z + .06, .06, 'shell', PALE, .02)
    k.plate(offset([(-g[0][0], g[0][1]), (g[0][0], g[0][1]), (g[0][0], 11.2), (-g[0][0], 11.2)], .02), z, .3, 'shell', PANEL, .03)


def bridge(k):
    """Three folds of glass across the bay, leaning out over the gate."""
    base, y0, y1, top = 11.3, 13.3, 17.5, 18.7
    z, lean = FACE, 1.15
    plan = lambda d, e=0.0: [(-MID + .02, z + 1.1 + min(0, d - 5.0) * .6), (-8.4 - e, z + d), (8.4 + e, z + d), (MID - .02, z + 1.1 + min(0, d - 5.0) * .6)]
    def strip(d0, ya, d1, yb, fin, col, e0=0.0, e1=0.0):
        p, q = plan(d0, e0), plan(d1, e1)
        k.mesh([(x, ya, w) for x, w in p] + [(x, yb, w) for x, w in q], [(j, j + 1, 5 + j, 4 + j) for j in range(3)], fin, col)
    # the belly, its lip, the sill
    strip(2.2, base, 4.7, base + 1.15, 'graphite', IRON_PALE, .8)
    strip(4.7, base + 1.15, 5.0, base + 1.35, 'graphite', EDGE)
    strip(5.0, base + 1.35, 5.06, y0 - .10, 'graphite', IRON_PALE)
    strip(5.06, y0 - .10, 4.98, y0, 'graphite', EDGE)
    k.poly([(x, base, w) for x, w in plan(2.2, .8)] + [(MID, base, z), (-MID, base, z)], 'graphite', IRON)
    # the glass and the visor over it
    strip(4.9, y0, 4.9 + lean, y1, 'glass', (.02, .03, .035))
    strip(4.96 + lean, y1, 5.25 + lean, y1 + .10, 'graphite', EDGE)
    strip(5.25 + lean, y1 + .10, 5.10 + lean, top, 'graphite', IRON_PALE)
    strip(5.10 + lean, top, 4.6 + lean, top + .02, 'graphite', EDGE)
    k.poly([(x, top, w) for x, w in plan(4.62 + lean)] + [(MID, top, z - .2), (-MID, top, z - .2)], 'graphite', GRAPHITE)
    # its posts: two at the folds, thin ones between
    p, q = plan(4.94), plan(4.94 + lean)
    at = [(p[i], q[i], .17) for i in (1, 2)]
    for (i, j), n in (((0, 1), 2), ((1, 2), 5), ((2, 3), 2)):
        for t in range(1, n):
            f = lambda r: tuple(r[i][a] + (r[j][a] - r[i][a]) * t / n for a in (0, 1))
            at.append((f(p), f(q), .05))
    for (x0, w0), (x1, w1), r in at:
        k.mesh([(x0 - r, y0, w0), (x0 + r, y0, w0), (x1 + r, y1, w1), (x1 - r, y1, w1), (x0 - r, y0, w0 - .22), (x0 + r, y0, w0 - .22), (x1 + r, y1, w1 - .22), (x1 - r, y1, w1 - .22)],
               [(0, 1, 2, 3), (4, 0, 3, 7), (1, 5, 6, 2), (5, 4, 7, 6)], 'graphite', IRON)
    # the room: a pale back wall with the pictures of the deck on it, desks along the glass
    back, floor = z - .6, y0 - .62
    k.box((-MID, floor, back), (MID, y1, back + .01), 'shell', PALE, only=['+z'])
    k.poly([(x, floor, w - .1) for x, w in plan(4.9)] + [(MID, floor, back), (-MID, floor, back)], 'graphite', GRAPHITE)
    k.poly([(-MID, y1 - .003, back), (MID, y1 - .003, back)] + [(x, y1 - .003, w - .1) for x, w in reversed(plan(4.9 + lean))], 'shell', PANEL)
    for x, side in ((-MID, '+x'), (MID, '-x')):
        k.box((x, floor, back), (x + .001, y1, z + 1.6), 'shell', PANEL, only=[side])
    with k.frame((0, y1 - .006, z + 1.7), (1, 0, 0), (0, 0, 1)):
        for a, b in split(-10.5, 10.5, (1, 1, 1)):
            k.channel_light(a + .5, -.10, b - .5, .10, 0, WARM, 1500, depth=.02, gain=.75)
    # beams under its ceiling: from the deck below one sees little else
    for x in (-10.9, -7.0, -3.5, 0, 3.5, 7.0, 10.9):
        k.bar(x - .09, x + .09, y1 - .30, y1 - .004, back, z + (4.6 if abs(x) < 8.4 else 2.9), 'graphite', IRON, .02, skip=('+y', '-z'))
    for i, (x, w) in enumerate(((-10.3, 3.2), (-5.1, 5.4), (1.1, 5.4), (6.5, 3.6), (10.8, 2.6))):
        k.plate(rounded(x - w / 2, floor + 1.9, x + w / 2, floor + 4.1, .06), back + .08, .07, 'gloss', INK, .01)
        with k.at(x, floor + 3.0, back + .083):
            parts.ui(k, w - .3, 1.9, ('TRAFFIC', 'BERTH', 'PRESSURE')[i % 3], seed=i)
    for x in (-6.4, -3.2, 0, 3.2, 6.4):
        k.bar(x - 1.25, x + 1.25, floor, floor + .95, z + 3.3, z + 4.2, 'shell', SLATE, .04)
        with k.pitched(x, floor + .97, z + 3.9, 24):
            k.plate(rounded(-1.1, 0, 1.1, .74, .05), 0, .05, 'gloss', INK, .01)
        k.bar(x - .30, x + .30, floor + .45, floor + 1.35, z + 2.35, z + 2.5, 'graphite', GRAPHITE, .06)
    # under the belly: the light for the gate and the deck before it
    with k.frame((0, base - .002, z + 1.5), (1, 0, 0), (0, 0, 1)):
        for a, b in split(-11.4, 11.4, (1, 1, 1)):
            k.channel_light(a + .5, -.13, b - .5, .13, 0, DAY, 620, depth=.05, gain=.75)


def brow(k):
    """Over the bridge one great field, lit from the trough on the bridge's roof. The berth's
    number is on it, in paint."""
    z, y0, y1 = FACE, 18.9, 47.4
    k.sheet(rect(-MID - .1, 14, MID + .1, 50), z - 1.0, 'graphite', INK)
    hole = cut(-MID + 1.6, y0 + 2.2, MID - 1.6, y1 - 1.9, 2.2)
    k.band(hole, offset(hole, .36), z, z - .70, 'graphite', IRON)
    k.plate(rect(-MID + .03, y0, MID - .03, y1), z, .3, 'shell', PANEL, .05, [hole])
    inner = offset(hole, .38)
    cells = [clip(inner, lambda r: r[0] - p, lambda r: q - r[0]) for p, q in split(-MID + 1.98, MID - 1.98, (1, 2, 1))]
    k.field(cells, z - .62, .3, 'shell', vault.FIELD, gap=.05, bevel=.035)
    k.text('01', 7.2, 'print', (.215, .222, .228), font='light', align='c', x=0, y=y0 + 10.2, z=z - .62)
    # the trough
    k.prism_x([(18.7, z + 1.2), (18.7, z + 2.0), (19.5, z + 2.0), (19.5, z + 1.86), (18.9, z + 1.6), (18.9, z + 1.2)], -MID + .1, MID - .1, 'graphite', IRON)
    k.poly([(-MID + .6, 18.96, z + 1.5), (MID - .6, 18.96, z + 1.5), (MID - .6, 18.96, z + .7), (-MID + .6, 18.96, z + .7)], 'lamp', tuple(c * .4 for c in WASH))
    k.light('area', (0, 19.1, z + 1.1), (0, 1, -.10), WASH, 2500, size=2 * MID - 1.6, size_y=.7, spread=math.radians(128))


def plinth(k, x):
    """The foot of a rib, flush with it: people walk close by."""
    w = HALF + .12
    k.prism_x([(0, -59.93), (1.5, -59.93), (1.75, -60.0), (1.75, -62.2), (0, -62.2)], x - w, x + w, 'graphite', IRON, caps=True)


def storey(k, a, b, i, s):
    """A freight door in each bay, shut; the light for it under the gallery."""
    z, top, mid = -61.4, GALLERY - 1.05, (a + b) / 2
    shape = (5.3, 6.1, 1.35)
    with k.at(mid, 0, z):
        g, w = eight(shape, 1.5), (b - a) / 2
        k.plate([(-w, 0), g[0], g[1], g[2], g[3], g[4], g[5], (w, 0), (w, top), (-w, top)], 0, .4, 'shell', PANEL, .03)
        for t in (-1, 1):
            q = sorted((t * 7.25, t * (w - .35)))
            k.plate(cut(q[0], .55, q[1], 6.9, .3), .05, .05, 'shell', PALE, .02)
        lock(k, shape, 2.5, str(4 + i + (0 if s > 0 else 2)).zfill(2), AMBER if i == s > 0 else ICE, f=1.6, glow=.34, watts=28)
        with k.lying(z=-.1):
            k.plate(rect(-shape[0] - .3, -.7, shape[0] + .3, 1.2), .012, .012, 'tread', DARK_ALLOY, .008)
    with k.frame((0, top - .002, -61.05), (1, 0, 0), (0, 0, 1)):
        k.channel_light(a + 1, -.05, b - 1, .05, 0, DAY, 520, depth=.03, gain=.7)


def corner(k):
    """Where the galleries of two walls meet: this wall shuts the other's end, and its own."""
    z = -wall.WALL
    k.plate(rect(SIDE + .05, 0, 66.6, 15.2), z, .3, 'shell', PANEL, .03)
    k.box((SIDE, GALLERY - 1.05, -66.4), (SIDE + .05, GALLERY_TOP, z), 'shell', PANEL, only=['-x'])
    k.box((SIDE - .30, 0, -61.5), (SIDE + .10, GALLERY - 1.05, -60.75), 'graphite', IRON, only=['-x', '+z'])


def head(k):
    """The beam under the roof, and the dark over it."""
    z = FACE
    k.bar(-62, 62, 47.4, 50.4, z - .4, z + 2.6, 'graphite', IRON, .15, skip=('-z',))
    k.sheet(rect(-66.9, 50, 66.9, 57.9), z, 'graphite', GRAPHITE)
    with k.frame((0, 47.4, z + 1.8), (1, 0, 0), (0, 0, 1)):
        for a, b in ((-36, -19), (-11, 11), (19, 36)):
            k.channel_light(a, -.3, b, .3, 0, WASH, 900, depth=.08, gain=.4)
