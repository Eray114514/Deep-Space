"""Crew lifts in the recess left of the gate, made to be walked up to. L1 goes to the
living ring: its leaves are parts of their own (groups LiftL and LiftR) and behind them
there is nothing, for the car of ../habitat to stand in. L2 goes to the concourse and
stays shut under an amber light.

The opening, the sill and the place of the leaves are those of ../habitat/habplan.py:
the car is set down with its frame at the middle of the door of L1, on the plane of the
back wall.
"""
from forge import *

BACK = BAY_BACK
DOORS = [(9.55, 'L1', 'HABITAT RING'), (13.15, 'L2', 'CONCOURSE')]     # centre, name, where it goes
HALF, HEAD = .65, 2.20             # half width and height of the opening
FRAME = .40                        # breadth of the portal beside it
LEAF = (-.150, -.108)              # back and front of the leaves, from the wall
GAP = (-.200, -.170)               # between the sills
DADO = 1.02


def build(k):
    with k.gate():
        with k.at(mirror='x'):
            shell(k)
            for c, name, to in DOORS:
                with k.at(x=c, z=BACK):
                    portal(k, name, to)
                    sill(k)
                    leaves(k, name)
            post(k, (DOORS[0][0] + DOORS[1][0]) / 2)
            bench(k)


def smooth(k, outline, z, depth, fin, col, r=.004, holes=(), edge=None, walls=True):
    """A plate whose rim is rounded in three facets: it is looked at from arm's length."""
    ring = [(r * (1 - math.cos(a)), r * (1 - math.sin(a))) for a in (0, math.pi / 6, math.pi / 3, math.pi / 2)]
    k.sheet(offset(outline, r), z, fin, col, [offset(h, -r) for h in holes])
    for (i0, d0), (i1, d1) in zip(ring, ring[1:]):
        k.band(offset(outline, i0), offset(outline, i1), z - d0, z - d1, fin, col)
        for h in holes:
            k.band(offset(h, -i1), offset(h, -i0), z - d1, z - d0, fin, col)
    side, tone = edge or (fin, col)
    if walls and depth > r:
        k.band(outline, outline, z - depth, z - r, side, tone)
        for h in holes:
            k.band(h, h, z - r, z - depth, side, tone)


def shell(k):
    """Back wall in tall plates between the portals, cheeks, ceiling, plinth."""
    z = BACK
    edge = HALF + FRAME
    a, b = DOORS[0][0], DOORS[1][0]
    runs = [(BAY_U0 + .02, a - edge, (PANEL, PANEL)), (a + edge, b - edge, (PANEL, PALE)), (b + edge, BAY_U1 - .02, (PANEL, PALE))]
    for u0, u1, (low, high) in runs:
        n = max(1, round((u1 - u0) / .85))
        for i in range(n):
            p, q = u0 + (u1 - u0) * i / n + .005, u0 + (u1 - u0) * (i + 1) / n - .005
            smooth(k, rect(p, .125, q, DADO - .005), z, .045, 'shell', low, .005, edge=('graphite', INK))
            smooth(k, rect(p, DADO + .030, q, 2.62), z, .045, 'shell', high, .005, edge=('graphite', INK))
            for x in (p + .035, q - .035):
                for y in (DADO + .066, 2.585):
                    k.screw(x, y, z, .0060)
        # a rail of dark metal in the joint, where hands and trolleys touch
        k.prism_x([(DADO - .002, z - .02), (DADO - .002, z + .010), (DADO + .003, z + .015), (DADO + .022, z + .015), (DADO + .027, z + .010), (DADO + .027, z - .02)], u0, u1, 'graphite', GRAPHITE)
        k.prism_x([(0, z - .05), (0, z + .012), (.010, z + .014), (.105, z + .004), (.112, z - .001), (.112, z - .05)], u0, u1, 'seal', RUBBER)
    # a row of vents over all of it
    lo, hi = 2.645, BAY_Y - .165
    cuts = [BAY_U0 + .02, a - 1.0, a + 1.0, b - 1.0, b + 1.0, BAY_U1 - .02]
    for i, (p, q) in enumerate(zip(cuts, cuts[1:])):
        o = rect(p + .005, lo, q - .005, hi)
        if i % 2:
            holes = [slot(p + .16, q - .16, lo + .070 + j * .030, .0075, 6) for j in range(6)]
            smooth(k, o, z, .045, 'shell', SLATE, .005, holes, edge=('graphite', INK))
        else:
            smooth(k, o, z, .045, 'shell', SLATE, .005, edge=('graphite', INK))
    k.sheet(rect(BAY_U0, 0, BAY_U1, BAY_Y), z - .046, 'graphite', INK, [rect(c - HALF - .06, 0, c + HALF + .06, HEAD + .06) for c, *_ in DOORS])
    # cheeks: two plates each with an open joint, the reveal of the wall in front
    for u, turn in ((BAY_U0, 1), (BAY_U1, -1)):
        with (k.frame((u, 0, 0), (0, 0, -1), (0, 1, 0)) if turn > 0 else k.frame((u, 0, 0), (0, 0, 1), (0, 1, 0))):
            x0, x1 = (-WALL, -z) if turn > 0 else (z, WALL)
            k.sheet(rect(x0, 0, x1, BAY_Y), -.030, 'graphite', INK)
            for y0, y1, tone in ((.125, DADO - .005, PANEL), (DADO + .030, BAY_Y - .01, PANEL)):
                m = (x0 + x1) / 2
                for p, q in ((x0 + .004, m - .005), (m + .005, x1 - .002)):
                    smooth(k, rect(p, y0, q, y1), 0, .03, 'shell', tone, .005, edge=('graphite', INK))
            k.prism_x([(DADO - .002, -.02), (DADO - .002, .010), (DADO + .003, .015), (DADO + .022, .015), (DADO + .027, .010), (DADO + .027, -.02)], x0, x1, 'graphite', GRAPHITE)
            k.prism_x([(0, -.05), (0, .012), (.010, .014), (.105, .004), (.112, -.001), (.112, -.05)], x0, x1, 'seal', RUBBER)
    # a cove along the top of the back wall washes the doors
    with k.overhead(BAY_Y - .006, z + .14):
        k.channel_light(BAY_U0 + .1, -.035, BAY_U1 - .1, .035, 0, DAY, 330, depth=.02)
    k.box((BAY_U0, BAY_Y - .16, z + .22), (BAY_U1, BAY_Y - .005, z + .24), 'graphite', GRAPHITE, only=['+z', '-z', '-y'])


def path(d):
    return [(HALF + d, 0), (HALF + d, HEAD + d), (-HALF - d, HEAD + d), (-HALF - d, 0)]


def portal(k, name, to):
    """A broad dark portal, splayed towards the opening, with a line of light in the splay."""
    top = .27
    rows = [(.055, .036), (.049, .034), (.008, -.072), (.004, -.078), (0, -.080), (0, LEAF[1] + .004), (.030, LEAF[1] + .004)]
    cols = [GRAPHITE, IRON, INK, GRAPHITE, GRAPHITE, INK]
    for (a, za), (b, zb), col in zip(rows, rows[1:], cols):
        p, q = path(a), path(b)
        k.mesh([(x, y, za) for x, y in p] + [(x, y, zb) for x, y in q], [(j, 4 + j, 5 + j, 1 + j) for j in range(3)], 'graphite', col)
    # the face: two uprights and a head, thin joints between them
    inner = HALF + .055
    outer = HALF + FRAME - .006
    for s in (-1, 1):
        x0, x1 = sorted((s * inner, s * outer))
        smooth(k, rect(x0, 0, x1, HEAD + .052), .036, .09, 'graphite', IRON, .006)
        # a softer plate let into it
        well = rounded(x0 + .055, .19, x1 - .055, 2.05, .018, 5)
        k.band(well, well, .0364, .028, 'graphite', INK)
        k.sheet(offset(well, -.003), .0366, 'graphite', INK, [well])
        smooth(k, offset(well, .004), .034, .008, 'graphite', IRON_PALE, .003)
        for y in (.095, 2.145):
            k.screw((x0 + x1) / 2, y, .036, .009)
    head = rect(-outer, HEAD + .058, outer, HEAD + top + .13)
    smooth(k, head, .036, .09, 'graphite', IRON, .006)
    for s in (-1, 1):
        pts = [(s * (HALF + .038), .03, .0058), (s * (HALF + .034), .03, -.0046), (s * (HALF + .034), HEAD + .034, -.0046), (s * (HALF + .038), HEAD + .038, .0058)]
        pts = [(x - s * .0010, y, w) for x, y, w in pts]
        k.mesh(pts, [(0, 1, 2, 3) if s < 0 else (3, 2, 1, 0)], 'lamp', tuple(q * .42 for q in ICE))
        k.light('area', (s * (HALF + .022), HEAD / 2, .004), (-s, 0, .55), ICE, 1.1, size=.012, size_y=HEAD - .1, spread=math.radians(160))
        k.box((s * (HALF + .0005), 0, LEAF[1] + .001), (s * (HALF + .012), HEAD, LEAF[1] + .0045), 'seal', RUBBER)
    # which car, where to, and whether it runs
    y = HEAD + .225
    smooth(k, rounded(-.36, y - .052, .36, y + .052, .012), .0405, .006, 'gloss', INK, .002)
    k.text(name, .056, 'print', WHITE, font='latin', x=-.31, y=y - .020, z=.0410)
    k.text(to, .034, 'print', GREY, font='light', x=-.13, y=y - .012, z=.0410, spacing=1.08)
    k.box((.27, y - .012, .0410), (.31, y + .010, .0425), 'signal', GREEN if name == 'L1' else AMBER)
    # the gap: a dark pit under it, the track of the leaves and a belt over it
    k.box((-HALF - .05, -.60, GAP[1] - .001), (HALF + .05, -.02, GAP[1]), 'graphite', GRAPHITE, only=['-z'])
    y = HEAD + .055
    run = sum(LEAF) / 2
    k.cyl((-1.02, y + .030, run), (1.02, y + .030, run), .0070, 'steel', STEEL, n=10)
    k.box((-1.02, y + .055, run - .006), (1.02, y + .060, run + .006), 'seal', RUBBER)
    if name != 'L1':
        k.sheet(rect(-1.02, -.6, 1.02, HEAD + .2), GAP[0], 'void', INK)


def sill(k):
    """Extruded, ribbed, with one groove for the shoes of the leaves."""
    w0, w1, run = GAP[1], .030, sum(LEAF) / 2
    pts, edge = [(-.020, w1), (0, w1)], w1 - .008
    while edge > w0 + .006:
        if edge > run + .005 and edge - .008 < run + .005:
            pts += [(0, run + .0042), (-.0105, run + .0042), (-.0105, run - .0042), (0, run - .0042)]
            edge = run - .0045
            continue
        pts += [(0, edge), (-.0014, edge - .0007), (-.0014, edge - .0032), (0, edge - .0039)]
        edge -= .008
    pts += [(0, w0), (-.020, w0)]
    k.prism_x([(y + .004, w) for y, w in pts], -HALF - .02, HALF + .02, 'alloy', ALLOY)
    for s in (-1, 1):
        k.box((s * (HALF + .02), -.0085, LEAF[0] - .004), (s * 1.32, -.0070, LEAF[1] + .004), 'alloy', DARK_ALLOY, only=['+y'])


def leaves(k, name):
    face, back = LEAF[1], LEAF[0]
    mid = (face + back) / 2
    for s, part in ((-1, 'LiftL'), (1, 'LiftR')):
        with k.into(part if name == 'L1' else k.group):
            x = lambda d: s * (.0022 + d)
            span = HALF + .012 - .0022
            box = lambda d0, y0, d1, y1: (min(x(d0), x(d1)), y0, max(x(d0), x(d1)), y1)
            y0, y1 = .0105, HEAD + .018
            slit = rounded(*box(.255, .92, .345, 2.02), .020, 6)
            well = rounded(*box(.120, .36, span - .085, 2.075), .014, 5)
            with k.at(z=face):
                # the sheet, a pressed field in it, a narrow light in the field
                smooth(k, rect(*box(0, y0, span, y1)), 0, .004, 'shell', PALE, .0025, [well], walls=False)
                k.band(well, well, -.002, -.0075, 'graphite', GRAPHITE)
                smooth(k, offset(well, .003), -.0040, .004, 'shell', PANEL, .0018, [slit])
                k.band(slit, slit, -.005, -.018, 'graphite', INK)
                k.sheet(slit, -.018, 'gloss', INK)
                inner = offset(slit, .010)
                k.sheet(inner, -.0176, 'lamp', tuple(q * (.16 if name == 'L1' else .03) for q in WARM))
                # grip along the leading edge, kick plate, a shallow pull
                smooth(k, rect(*box(.010, .30, .078, 2.075)), .0022, .0022, 'alloy', DARK_ALLOY, .0011)
                smooth(k, rect(*box(.006, y0 + .010, span - .006, .200)), .0014, .0014, 'alloy', DARK_ALLOY, .0009)
                for d in (.030, span - .040):
                    for y in (y0 + .030, .180):
                        k.screw(x(d), y, .0014, .0045)
            k.box((x(0), y0, back + .0015), (x(span), y1, face - .0015), 'alloy', DARK_ALLOY, only=['+y', '-y', '+x' if s > 0 else '-x'])
            k.box((x(0), y0, back + .003), (x(.0005), y1, face - .003), 'graphite', GRAPHITE, only=['-x' if s > 0 else '+x'])
            k.box((x(0), y0, back), (x(span), y1, back + .001), 'graphite', IRON, only=['-z'])
            if s > 0:
                k.cyl((x(-.001), y0 + .002, mid), (x(-.001), y1 - .004, mid), .0062, 'seal', RUBBER, n=14)
            else:
                for w in (-.0105, .0105):
                    k.box((x(-.0016), y0, mid + w - .0018), (x(.001), y1, mid + w + .0018), 'seal', RUBBER)
            for d in (.110, .545):
                k.box((x(d) - .036, -.0045, mid - .0029), (x(d) + .036, .0125, mid + .0029), 'seal', GREY)
                k.box((x(d) - .046, .0085, mid - .010), (x(d) + .046, .0125, mid + .010), 'steel', DARK_ALLOY)


def post(k, x):
    """Call plate on the wall between the doors: two round keys with a lit collar."""
    z = BACK
    o = rounded(x - .075, 1.05, x + .075, 1.50, .018, 6)
    k.sheet(offset(o, -.005), z + .0004, 'graphite', INK)
    smooth(k, o, z + .012, .012, 'graphite', GRAPHITE, .0035)
    smooth(k, offset(o, .009), z + .0128, .002, 'alloy', DARK_ALLOY, .0010)
    smooth(k, rounded(x - .050, 1.330, x + .050, 1.470, .008), z + .0138, .003, 'gloss', INK, .0010)
    k.text('L1', .030, 'print', WHITE, font='latin', align='c', x=x - .024, y=1.418, z=z + .0142)
    k.text('L2', .030, 'print', GREY, font='latin', align='c', x=x + .024, y=1.418, z=z + .0142)
    for dx, col in ((-.024, GREEN), (.024, AMBER)):
        k.sheet(rect(x + dx - .013, 1.372, x + dx + .013, 1.380), z + .0142, 'signal', col)
    for y, up in ((1.245, True), (1.150, False)):
        k.lathe((x, y, z + .0128), (0, 0, 1), [(.030, 0), (.030, .0024), (.0284, .0040), (.0240, .0040), (.0228, .0028), (.0228, -.002)], 'steel', DARK_ALLOY, n=44)
        k.sheet(circle(x, y, .0228, 44), z + .0134, 'signal', tuple(q * (.9 if up else .22) for q in ICE), [circle(x, y, .0200, 44)])
        k.lathe((x, y, z + .0128), (0, 0, 1), [(.0196, -.001), (.0196, .0050), (.0182, .0064), (.0150, .0066), (.0080, .0056), (0, .0052)], 'graphite', IRON, n=44)
        s = 1 if up else -1
        k.sheet([(x - s * .0085, y - s * .0045), (x + s * .0085, y - s * .0045), (x, y + s * .0070)], z + .0196, 'signal' if up else 'print', ICE if up else GREY)
    for px, py in ((-.058, 1.070), (.058, 1.070), (-.058, 1.480), (.058, 1.480)):
        k.screw(x + px, py, z + .0128, .0030)
    k.text('CREW LIFTS', .072, 'print', GREY, font='light', align='c', x=x, y=2.24, z=z, spacing=1.1)


def bench(k):
    """A slab let into the wall right of the doors, two pads on it, a pad to lean on."""
    z = BACK
    u0, u1 = DOORS[1][0] + HALF + FRAME + .22, BAY_U1 - .10
    m = (u0 + u1) / 2
    k.prism_x([(.392, z), (.392, z + .44), (.418, z + .505), (.450, z + .515), (.458, z + .507), (.458, z)], u0, u1, 'graphite', GRAPHITE, caps=True)
    for a, b in ((u0 + .012, m - .003), (m + .003, u1 - .012)):
        pad(k, a, b, lambda x, y: (x, .458, z + .500 - y), .48, (0, 1, 0), .050)
        pad(k, a, b, lambda x, y: (x, .600 + y, z), .40, (0, 0, 1), .046)
    k.prism_x([(.30, z), (.30, z + .020), (.392, z + .060), (.392, z)], u0 + .03, u1 - .03, 'graphite', INK, caps=True)
    k.channel_light(u0 + .05, .345, u1 - .05, .357, z + .045, ICE, 3, depth=.008, gain=.5)


def pad(k, a, b, place, wide, up, h):
    """Upholstery drawn down to its seams; `place` lays (along, across) on the slab."""
    nx, ny, e = 26, 14, .024
    xs = [a + e * (1 - math.cos(math.pi / 2 * i / 4)) for i in range(4)] + [a + e + (b - a - 2 * e) * i / nx for i in range(nx + 1)] + [b - e * (1 - math.cos(math.pi / 2 * (3 - i) / 4)) for i in range(4)]
    ys = [e * (1 - math.cos(math.pi / 2 * i / 4)) for i in range(4)] + [e + (wide - 2 * e) * i / ny for i in range(ny + 1)] + [wide - e * (1 - math.cos(math.pi / 2 * (3 - i) / 4)) for i in range(4)]
    pts = []
    for y in ys:
        for x in xs:
            d = min(x - a, b - x, y, wide - y)
            r = min(1, d / e)
            rise = h - e + e * math.sqrt(max(0, 1 - (1 - r) ** 2)) + .007 * (min(1, (x - a) / .2) * min(1, (b - x) / .2) * min(1, y / .16) * min(1, (wide - y) / .16)) ** .6
            rise -= .004 * math.exp(-((x - (a + b) / 2 - .06) / .16) ** 2 - ((y - wide * .5) / .14) ** 2)
            pts.append(tuple(np.array(place(x, y)) + np.array(up) * rise))
    n = len(xs)
    faces = [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(len(ys) - 1) for i in range(n - 1)]
    k.mesh(pts, faces, 'soft', CLOTH)
    rim = [(x, 0) for x in (a, b)] + [(x, wide) for x in (b, a)]
    low = [place(x, y) for x, y in rim]
    high = [tuple(np.array(p) + np.array(up) * (h - e)) for p in low]
    k.mesh(low + high, [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)], 'soft', CLOTH)
