"""Ribs, leaning walls, roof and bridge crane of the flight deck."""
from deckplan import *

LEAN = SHELL[1], SHELL[2]
FIELD = (.330, .338, .344)


def build(k):
    for side in (1, -1):
        with k.flank(side):
            for i, x in enumerate(RIBS):
                rib(k, x, i, side)
            for i, (a, b) in enumerate(BAYS):
                lean(k, a, b, i, side)
                roof(k, a, b, i, side)
    with k.deck():
        crane(k, -146.0)


def rib(k, at, number, side, path=RIB, shoe=True):
    """`path`: the line it follows, from the floor up. The end wall has its own, upright all the way."""
    H = HALF
    k.arch([(7, -H), (.62, -H), (.16, -H + .46), (.16, -.72), (.9, -.56), (.9, .56), (.16, .72), (.16, H - .46), (.62, H), (7, H)],
           path, at, 'graphite', [IRON, IRON_PALE, INK, INK, INK, INK, INK, IRON_PALE, IRON])
    # plates on the face, either side of the channel; the long member has few
    L = math.dist(path[1], path[2])
    for (p, q), cuts in zip(zip(path, path[1:]), ([3.6, 10.6], [4.2, 14.6, 25.0, L - 4.2], [4.4, 14.0, 23.6, 33.2, 47.0])):
        with k.run(p, q):
            for y0, y1 in zip(cuts, cuts[1:]):
                for s in (-1, 1):
                    x0, x1 = sorted((at + s * .74, at + s * (H - .5)))
                    k.plate(rect(x0, y0 + .03, x1, y1 - .03), 0, .16, 'graphite', IRON_PALE, .035)
            for s in (-1, 1):
                k.cyl((at + s * .22, cuts[0], -.62), (at + s * .22, cuts[-1], -.62), .10, 'alloy', DARK_ALLOY, n=10, caps=(False, False))
    # a sleeve holds the members together at each bend
    for p, q, r, near, far in [(*path[:3], 2.7, 3.9)] + ([(*path[1:4], 3.9, 4.1)] if len(path) > 3 else []):
        a, b = _toward(q, p, near), _toward(q, r, far)
        k.arch([(1.6, -H - .34), (-.16, -H - .34), (-.42, -H - .08), (-.42, H + .08), (-.16, H + .34), (1.6, H + .34)], [a, q, b], at,
               'graphite', [IRON, IRON_PALE, IRON, IRON_PALE, IRON], caps=True)
        for u, v, y0, y1 in ((p, q, math.dist(p, q) - near + .45, math.dist(p, q) - .55), (q, r, .55, far - .45)):
            with k.run(u, v):
                k.plate(cut(at - H + .3, y0, at + H - .3, y1, .3), .50, .1, 'graphite', IRON_PALE, .03)
                for s in (-1, 1):
                    for y in (y0 + .42, y1 - .42):
                        k.cyl((at + s * (H - .85), y, .50), (at + s * (H - .85), y, .56), .13, 'alloy', DARK_ALLOY, n=12, caps=(False, True))
    if shoe:
        foot(k, at, number)
    # doors of the gallery through the leg
    for s in (-1, 1):
        with k.frame((at + s * H, 0, 0), (0, 0, -s), (0, 1, 0)):
            c = s * 64.0
            k.plate(cut(c - .95, GALLERY, c + .95, GALLERY + 2.9, .3, '0011'), .10, .10, 'graphite', IRON_PALE, .03,
                    [cut(c - .62, GALLERY + .04, c + .62, GALLERY + 2.4, .2, '0011')])
            k.plate(cut(c - .62, GALLERY + .04, c + .62, GALLERY + 2.4, .2, '0011'), .03, .03, 'shell', PANEL, .01)
            k.channel_light(c - .5, GALLERY + 2.56, c + .5, GALLERY + 2.64, .102, ICE, 6, depth=.02, gain=.6)


def foot(k, at, number):
    w = HALF + .55
    k.prism_x([(0, -58.7), (1.5, -58.7), (3.5, -59.75), (3.5, -62.2), (0, -62.2)], at - w, at + w, 'graphite', IRON, caps=True)
    with k.at(at, 0, -58.7):
        k.plate(cut(-w + .3, .22, w - .3, 1.36, .22, '0011'), .06, .06, 'graphite', IRON_PALE, .025)
        k.text('R%d' % (6 - number), .52, 'print', GREY, font='latin', align='l', x=-w + .62, y=.62, z=.06)
        k.channel_light(.4, .66, w - .7, .76, .061, WARM, 26, depth=.04, gain=.8)


def _toward(a, b, d):
    t = d / math.dist(a, b)
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def lean(k, a, b, i, side):
    """The tall leaning face."""
    with k.run(*LEAN):
        fields(k, a, b, i, side, math.dist(*LEAN), side > 0 and i in (2, 3))


def fields(k, a, b, i, side, L, window=False, edge=None):
    """A frame of mid-grey plates holds two large pale fields that lie deeper; the light on
    the ledge below runs up over them. `edge` cuts the bay off where another wall leans in."""
    m0, m1 = 17.6, 20.0                             # the belt between the fields
    trim = lambda cell, gap=0.0: clip(cell, lambda p: edge(p) - gap) if edge else cell
    k.sheet(trim(rect(a - .4, -.4, b + .4, L + .2)), -1.0, 'graphite', INK)
    x0, x1 = a + 1.5, b - 1.5
    for y0, y1, c in ((2.0, m0 - .9, 1.5), (m1 + .9, L - 2.2, 1.5)):
        hole = trim(cut(x0, y0, x1, y1, c), 1.5)
        # frame, mitred at the corners of the field
        outer = trim(rect(a, 1.0 if y0 < m0 else m1, b, m0 if y0 < m0 else L - .4))
        k.band(offset(hole, .0), offset(hole, .32), .0, -.62, 'graphite', IRON)
        k.plate(outer, 0, .3, 'shell', PANEL, .05, [hole])
        inner = offset(hole, .34)
        q1 = max(p[0] for p in inner)
        cells = []
        for j, (p, q) in enumerate(split(min(p[0] for p in inner), q1, ((2, 3), (3, 2), (1, 1))[(i + (side < 0) + (y0 > m0)) % 3])):
            cells.append(clip(inner, lambda r: r[0] - p, lambda r: q - r[0]))
        k.field([c_ for c_ in cells if c_], -.55, .3, 'shell', FIELD, gap=.05, bevel=.035)
        # one inspection cover, low in the corner of the field
        g = x1 - 3.3 if (i + side) % 2 and not edge else x0 + 1.3
        k.plate(cut(g, y0 + 1.5, g + 2.0, y0 + 2.9, .2), -.49, .06, 'graphite', IRON_PALE, .02)
        for t in range(5):
            k.box((g + .3, y0 + 1.78 + .18 * t, -.49), (g + 1.7, y0 + 1.86 + .18 * t, -.485), 'graphite', INK, only=['+z'])
    if window:
        lounge(k, a, b, m0, m1)
        return
    far = b + .4 if not edge else a + 1.0
    while edge and edge((far, m1)) > .3:
        far += .1
    for y, r in ((m0 + .62, .20), (m0 + 1.2, .20), (m0 + 1.8, .28)):
        k.cyl((a - .4, y, -.55), (far, y, -.55), r, 'alloy', DARK_ALLOY, n=14, caps=(False, False))
    for x in np.linspace(a + 1.8, far - 2.2, 4):
        k.bar(x - .3, x + .3, m0 + .03, m1 - .03, -1.0, -.12, 'graphite', IRON, .05)


def lounge(k, a, b, y0, y1):
    """Lit deck behind the wall: a window as long as the bay."""
    n = 6
    for j in range(n + 1):
        x = a + (b - a) * j / n
        k.bar(max(a, x - .09), min(b, x + .09), y0, y1, -.9, .06, 'graphite', IRON, .03)
    k.quad((a, y0, -.3), (b, y0, -.3), (b, y1, -.3), (a, y1, -.3), 'glass', (.02, .03, .035))
    k.sheet(rect(a, y0, b, y1), -.96, 'shell', SLATE)
    k.sheet(rect(a + .3, y1 - .42, b - .3, y1 - .2), -.95, 'lamp', tuple(c * .8 for c in WARM))
    k.light('area', ((a + b) / 2, y1 - .3, -.7), (0, -.75, .6), WARM, 420, size=b - a - 1, size_y=.2, spread=math.radians(170))


def roof(k, a, b, i, side):
    """Half of the roof. Over the pad stand the two great luminaires, elsewhere
    a narrow one; a dark spine with the services runs between."""
    p, q = SHELL[2], SHELL[3]
    L = p[0]                                        # Y is measured from the shoulder towards the axis
    y = lambda x: L - x
    lit = i in LIT
    x_out, x_in = (23.0, 9.6) if lit else (17.0, 12.6)
    with k.run(p, q):
        f_out, f_in = x_out + 1.6, 8.4
        k.sheet(rect(a - .4, -.2, b + .4, y(f_out) + .2), -.3, 'graphite', INK)
        cells = [rect(x0, y(L - .5), x1, y(37.2)) for x0, x1 in split(a, b, (1, 1))]
        cells += [rect(x0, y(36.9), x1, y(f_out + .3)) for x0, x1 in split(a, b, (1, 1))]
        k.field(cells, 0, .3, 'shell', SLATE, gap=.07, bevel=.04)
        x0, x1, y0, y1 = a + .7, b - .7, y(x_out), y(x_in)
        k.plate(rect(a, y(f_out), b, y(f_in)), .5, .85, 'graphite', IRON, .08, [rect(x0, y0, x1, y1)])
        if lit:
            k.softbox(x0, y0, x1, y1, .5, DAY, 52000, 2.0, 1.5, bars=3, gain=.8, spread=84)
        else:
            k.softbox(x0, y0, x1, y1, .5, COOL, 3000, 1.3, .9, bars=3, gain=.30)
        # spine: a deep channel between two rails
        k.pocket(rect(a - .4, y(8.4), b + .4, L), -.3, 3.0, 'graphite', INK, ('graphite', GRAPHITE))
        k.bar(a - 2.4, b + 2.4, y(8.3), y(7.3), -.9, .2, 'graphite', IRON, .05)
        k.box((a - 2.4, y(7.95), .2), (b + 2.4, y(7.65), .36), 'steel', STEEL)
        for x, r, z in ((5.9, .55, -2.2), (4.6, .32, -2.4), (3.7, .32, -2.4), (2.0, .75, -2.0)):
            k.cyl((a - 2.4, y(x), z), (b + 2.4, y(x), z), r, 'alloy' if r < .4 else 'graphite', DARK_ALLOY if r < .4 else IRON_PALE, n=20, caps=(False, False))
        for x in np.linspace(a + 1.6, b - 1.6, 4):
            k.bar(x - .18, x + .18, y(7.3), L, -3.0, -1.0, 'graphite', IRON, .04)


def crane(k, z):
    """Bridge crane, parked between the gate and the pad."""
    top = SHELL[2][1] - .36
    low = top - 3.4
    for s in (-1, 1):
        # end carriage under the rail
        k.prism_x([(top, z - 2.6), (top - 1.0, z - 3.4), (top - 1.6, z - 3.4), (top - 1.6, z + 3.4), (top - 1.0, z + 3.4), (top, z + 2.6)][::-1], s * 7.8 - .55, s * 7.8 + .55, 'graphite', IRON_PALE, caps=True)
        for e in (-1, 1):
            k.cyl((s * 7.8 - .62, top - .42, z + e * 2.1), (s * 7.8 + .62, top - .42, z + e * 2.1), .38, 'steel', STEEL, n=24, caps=(True, True))
        # girder
        k.cbox((-8.9, low + .1, z + s * 1.75 - .5), (8.9, top - 1.62, z + s * 1.75 + .5), 'shell', PANEL, .06)
        k.box((-8.9, top - 1.62, z + s * 1.75 - .11), (8.9, top - 1.5, z + s * 1.75 + .11), 'steel', STEEL)
        for x in np.linspace(-7.4, 7.4, 6):
            k.cbox((x - .09, low + .1, z + s * 1.75 - .56), (x + .09, top - 1.66, z + s * 1.75 + .56), 'graphite', IRON, .02)
    # trolley with its drum, and the block on four falls
    c = 2.6
    k.cbox((c - 1.7, top - 1.45, z - 2.3), (c + 1.7, top - .75, z + 2.3), 'graphite', IRON_PALE, .08)
    k.cyl((c - 1.3, low + .7, z), (c + 1.3, low + .7, z), .62, 'alloy', DARK_ALLOY, n=28)
    for x in np.linspace(c - 1.1, c + 1.1, 12):
        k.cyl((x - .03, low + .7, z), (x + .03, low + .7, z), .67, 'graphite', GRAPHITE, n=28)
    hook = low - 6.5
    for x in (-.55, -.4, .4, .55):
        k.cyl((c + x, hook + 1.4, z), (c + x, low + .7, z), .028, 'steel', STEEL, n=6, caps=(False, False))
    k.cbox((c - .8, hook + .2, z - .32), (c + .8, hook + 1.5, z + .32), 'shell', OCHRE, .08)
    k.cbox((c - .55, hook + .42, z - .37), (c + .55, hook + 1.2, z + .37), 'graphite', IRON, .04)
    k.cyl((c, hook - .3, z), (c, hook + .25, z), .16, 'steel', STEEL, n=16)
    arc = [(c + .36 * math.sin(t), hook - .62 - .36 * math.cos(t), z) for t in np.linspace(-2.2, 1.5, 9)]
    k.tube([(c, hook - .3, z)] + arc, .085, 'steel', STEEL)
