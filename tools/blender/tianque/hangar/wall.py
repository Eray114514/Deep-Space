"""The upright foot of the side walls between the ribs: bays on the floor, the
crew gallery over them, and the ledge with the light for the leaning face."""
from deckplan import *

WALL = SHELL[0][0]               # 62


def build(k):
    for side in (1, -1):
        with k.flank(side):
            for i, (a, b) in enumerate(BAYS):
                gallery(k, a, b, i, side)
                ledge(k, a, b, i)
                storey(k, a, b, i, side)


def ledge(k, a, b, i, aim=.22, watts=None):
    """Roof of the gallery. Its lip hides a trough of light that washes the
    leaning wall from below."""
    y = GALLERY_TOP
    k.prism_x([(y, -66.4), (y, -60.45), (y + .5, -60.1), (LEDGE + .55, -60.1), (LEDGE + .55, -60.35), (LEDGE, -60.5), (LEDGE, -62.6)], a, b, 'graphite', IRON)
    with k.at(0, 0, -60.1):
        k.field([rect(p, y + .6, q, LEDGE + .45) for p, q in split(a, b, (1, 1))], .05, .05, 'shell', PANEL, gap=.05, bevel=.02)
    k.poly([(a + .3, LEDGE + .01, -60.7), (b - .3, LEDGE + .01, -60.7), (b - .3, LEDGE + .01, -61.5), (a + .3, LEDGE + .01, -61.5)], 'lamp', tuple(c * .4 for c in WASH))
    k.light('area', ((a + b) / 2, LEDGE + .15, -61.05), (0, 1, aim), WASH, watts or (3500 if i in LIT else 2200), size=b - a - .8, size_y=.7, spread=math.radians(128))


def gallery(k, a, b, i, side):
    back = -66.4
    y0, y1 = GALLERY, GALLERY_TOP
    # floor and its fascia
    k.bar(a, b, y0 - 1.05, y0, back, -60.75, 'graphite', IRON, .06, skip=('-z',))
    with k.at(0, 0, -60.75):
        k.field([rect(p, y0 - .92, q, y0 - .16) for p, q in split(a, b, (1, 1, 1))], .06, .06, 'shell', PANEL, gap=.05, bevel=.02)
    k.poly([(a, y0 + .004, -60.8), (b, y0 + .004, -60.8), (b, y0 + .004, back), (a, y0 + .004, back)], 'deck', DECK)
    # a warm line along the top of its back wall
    k.box((a, y1 - .34, back + .1), (b, y1, back + .16), 'graphite', IRON, only=['+z', '-y'])
    k.sheet(rect(a + .2, y1 - .25, b - .2, y1 - .1), back + .163, 'lamp', tuple(c * .42 for c in WARM))
    k.light('area', ((a + b) / 2, y1 - .18, back + .3), (0, -.55, .8), WARM, 900, size=b - a - .4, size_y=.15, spread=math.radians(175))
    k.light('area', ((a + b) / 2, y1 - .12, -63.4), (0, -.3, -.95), WARM, 500, size=b - a - 1, size_y=.2, spread=math.radians(170))
    # back wall
    with k.at(0, 0, back):
        w = b - a
        glass = (a + .32 * w, a + .86 * w) if (i + (side > 0)) % 2 else (a + .14 * w, a + .52 * w)
        door = a + .16 * w if (i + (side > 0)) % 2 else a + .72 * w
        hole = rect(glass[0], y0 + .95, glass[1], y0 + 2.95)
        k.plate(rect(a, y0, b, y1), 0, .1, 'shell', PANEL, 0, [hole])
        room(k, glass[0], glass[1], y0 + .95, y0 + 2.95, i + side)
        k.plate(cut(door - .95, y0, door + .95, y0 + 2.75, .3, '0011'), .10, .10, 'graphite', IRON_PALE, .03, [cut(door - .62, y0 + .04, door + .62, y0 + 2.35, .2, '0011')])
        k.plate(cut(door - .61, y0 + .04, door + .61, y0 + 2.34, .2, '0011'), .04, .04, 'shell', PALE, .01)
        k.plate(rounded(door + .74, y0 + 1.15, door + .86, y0 + 1.42, .02), .115, .015, 'gloss', INK, .003)
    # parapet
    z = -60.95
    n = round((b - a) / 2.1)
    for j in range(n + 1):
        x = a + .05 + (b - a - .1) * j / n
        k.box((x - .03, y0, z - .06), (x + .03, y0 + 1.08, z + .02), 'graphite', IRON)
    for y, r in ((1.1, .032), (.78, .014), (.5, .014)):
        k.cyl((a, y0 + y, z), (b, y0 + y, z), r, 'alloy', ALLOY if y > 1 else DARK_ALLOY, n=10, caps=(False, False))
    k.box((a, y0, z - .02), (b, y0 + .16, z + .01), 'graphite', IRON)


def room(k, x0, x1, y0, y1, seed):
    """Lit room behind the gallery windows."""
    d = .55
    k.box((x0, y0, -d), (x1, y1, -d + .01), 'shell', SLATE, only=['+z'])
    k.box((x0, y0 - .02, -d), (x1, y0, 0), 'graphite', GRAPHITE, only=['+y'])
    k.box((x0, y1, -d), (x1, y1 + .02, 0), 'graphite', GRAPHITE, only=['-y'])
    n = max(2, round((x1 - x0) / 1.9))
    for i in range(n + 1):
        x = x0 + (x1 - x0) * i / n
        k.box((x - .045, y0, -.2), (x + .045, y1, .04), 'graphite', IRON, only=['+x', '-x', '+z'])
    k.quad((x0, y0, -.06), (x1, y0, -.06), (x1, y1, -.02), (x0, y1, -.02), 'glass', (.02, .03, .035))
    with k.overhead(y1 - .003, -d + .22):
        k.channel_light(x0 + .2, -.05, x1 - .2, .05, 0, WARM if seed % 3 == 0 else DAY, 150, depth=.015)


def storey(k, a, b, i, side):
    """The front of a bay on the floor: pale jambs and a lintel round an
    opening with cut corners."""
    import wallbays
    x0, x1, face = a + 1.7, b - 1.7, -61.4
    outer = rect(a, 0, b, GALLERY - 1.05)
    hole = cut(x0, .02, x1, STOREY, .9, '0011')
    with k.at(0, 0, face):
        top = GALLERY - 1.05
        left = [(a, 0), (x0, 0), (x0, STOREY - .9), (x0 + .9, STOREY), (x0 + .9, top), (a, top)]
        cells = [left, [(a + b - x, y) for x, y in reversed(left)], rect(x0 + .9, STOREY, x1 - .9, top)]
        k.field(cells, 0, .3, 'shell', [PALE, PALE, PANEL], gap=.05, bevel=.03, backing=None)
        # reveal
        k.plate(offset(hole, -.02), -.12, .02, 'graphite', IRON, 0, [offset(hole, .24)])
        k.band(offset(hole, .24), offset(hole, .24), -.12, -5.0, 'graphite', IRON)
        with k.at((x0 + x1) / 2, 0, -.14):
            wallbays.fit(k, i, side, (x1 - x0) / 2 - .24, STOREY - .24)
    # light over the front, from the underside of the gallery
    with k.frame((0, GALLERY - 1.052, -61.05), (1, 0, 0), (0, 0, 1)):
        k.channel_light(a + 1, -.05, b - 1, .05, 0, DAY, 700, depth=.03, gain=.7)
