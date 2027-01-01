"""Crew lifts in the recess left of the gate, made to be walked up to. L1 goes to the
living ring: its leaves are parts of their own (groups LiftUp and LiftLow) and behind them
there is nothing, for the car of ../habitat to stand in. L2 goes to the concourse and
stays shut under an amber light.

The opening, the sill and the place of the leaves are those of ../habitat/habplan.py:
the car is set down with its frame at the middle of the door of L1, on the plane of the
back wall. The door is the one of the ring (../habitat/landing.py) in the metals of the
stores: a cast octagon, light behind its lip, leaves that part up and down at the height
of the rail. No sign over it, no handles, no glass.
"""
from forge import *

BACK = BAY_BACK
DOORS = [(9.55, 'L1', 'RING'), (13.15, 'L2', 'CONCOURSE')]     # centre, name, where it goes
HALF, HEAD, CORNER = .65, 2.20, .22  # half width and height of the opening, and how much of its upper corners is cut off
LEAF = (-.160, -.100)              # back and front of the leaves, from the wall
GAP = (-.200, -.170)               # between the sills
SEAM = .9525                       # where the leaves meet
RAIL = SEAM - .0125                # foot of the rail along the wall, which is as high
OUT = .262                         # breadth of the casting
LAMP = .034
SECTION = [(OUT, -.06), (OUT, .046), (OUT - .0035, .0545), (OUT - .010, .058), (.152, .058), (.1455, .0555), (.1420, .0490), (.1420, .0380), (.1360, .0380), (.1360, .0440), (.1310, .0480),
           (.0200, -.0300), (.0125, -.0345), (.0035, -.0380), (0, -.0430), (0, -.0600), (.0030, -.0640), (LAMP, -.0655), (LAMP, -.0880), (LAMP, LEAF[1] + .002)]
CAST, EDGE, DEEP = (.082, .086, .091), (.150, .156, .162), (.030, .032, .034)
TONES = [CAST, EDGE, EDGE, CAST, EDGE, CAST, DEEP, DEEP, DEEP, EDGE, CAST, EDGE, CAST, EDGE, CAST, DEEP, DEEP, None, DEEP]
UPPER, LOWER = (.300, .308, .314), (.250, .258, .264)


def build(k):
    with k.gate():
        with k.at(mirror='x'):
            shell(k)
            for c, name, to in DOORS:
                with k.at(x=c, z=BACK):
                    portal(k, name, to)
                    sill(k)
                    leaves(k, name, to)
            bench(k)


def mouth(d, foot=0.0):
    """The opening from the floor on the left, up, over and down again, `d` larger."""
    a, h, c = HALF + d, HEAD + d, CORNER + d * .586
    return [(-a, foot), (-a, h - c), (-a + c, h), (a - c, h), (a, h - c), (a, foot)]


def sweep(k, a, b, fin, col):
    p, q = mouth(a[0]), mouth(b[0])
    k.mesh([(x, y, a[1]) for x, y in p] + [(x, y, b[1]) for x, y in q], [(j, 6 + j, 7 + j, j + 1) for j in range(5)], fin, col)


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
    """Back wall in a few large plates between the doors, cheeks, ceiling, plinth."""
    z = BACK
    edge = HALF + OUT + .005
    a, b = DOORS[0][0], DOORS[1][0]
    dark = ('graphite', INK)
    top = 2.62
    runs = [(BAY_U0 + .02, a - edge, 1), (a + edge, b - edge, 1), (b + edge, BAY_U1 - .02, 2)]
    for u0, u1, n in runs:
        for i in range(n):
            p, q = u0 + (u1 - u0) * i / n + .004, u0 + (u1 - u0) * (i + 1) / n - .004
            smooth(k, rect(p, .125, q, RAIL - .005), z, .045, 'shell', PANEL, .005, edge=dark)
            smooth(k, rect(p, RAIL + .030, q, top), z, .045, 'shell', PALE, .005, edge=dark)
        # a rail of dark metal in the joint; the seam of the doors goes on with it
        k.prism_x([(RAIL - .002, z - .02), (RAIL - .002, z + .010), (RAIL + .003, z + .015), (RAIL + .022, z + .015), (RAIL + .027, z + .010), (RAIL + .027, z - .02)], u0, u1, 'graphite', GRAPHITE)
        k.prism_x([(0, z - .05), (0, z + .012), (.010, z + .014), (.105, z + .004), (.112, z - .001), (.112, z - .05)], u0, u1, 'seal', RUBBER)
    # over the doors, down to the shoulders of the castings
    for c, *_ in DOORS:
        m = [(c + x, y) for x, y in mouth(OUT + .005)]
        x0, x1 = c - edge + .004, c + edge - .004
        smooth(k, [(x0, m[1][1]), m[2], m[3], (x1, m[4][1]), (x1, top), (x0, top)], z, .045, 'shell', PALE, .005, edge=dark)
    # one dark course over all of it
    lo, hi = top + .012, BAY_Y - .165
    for p, q in ((BAY_U0 + .02, (a + b) / 2), ((a + b) / 2, BAY_U1 - .02)):
        smooth(k, rect(p + .004, lo, q - .004, hi), z, .045, 'shell', SLATE, .005, edge=dark)
    outline = [(BAY_U0, 0)]
    for c, *_ in DOORS:
        outline += [(c + x, y) for x, y in mouth(.10)]
    k.sheet([*outline, (BAY_U1, 0), (BAY_U1, BAY_Y), (BAY_U0, BAY_Y)], z - .046, 'graphite', INK)
    # cheeks: one plate each, the reveal of the wall in front
    for u, turn in ((BAY_U0, 1), (BAY_U1, -1)):
        with (k.frame((u, 0, 0), (0, 0, -1), (0, 1, 0)) if turn > 0 else k.frame((u, 0, 0), (0, 0, 1), (0, 1, 0))):
            x0, x1 = (-WALL, -z) if turn > 0 else (z, WALL)
            k.sheet(rect(x0, 0, x1, BAY_Y), -.030, 'graphite', INK)
            for y0, y1 in ((.125, RAIL - .005), (RAIL + .030, BAY_Y - .01)):
                smooth(k, rect(x0 + .004, y0, x1 - .002, y1), 0, .03, 'shell', PANEL, .005, edge=dark)
            k.prism_x([(RAIL - .002, -.02), (RAIL - .002, .010), (RAIL + .003, .015), (RAIL + .022, .015), (RAIL + .027, .010), (RAIL + .027, -.02)], x0, x1, 'graphite', GRAPHITE)
            k.prism_x([(0, -.05), (0, .012), (.010, .014), (.105, .004), (.112, -.001), (.112, -.05)], x0, x1, 'seal', RUBBER)
    # a cove along the top of the back wall washes the doors
    with k.overhead(BAY_Y - .006, z + .14):
        k.channel_light(BAY_U0 + .1, -.035, BAY_U1 - .1, .035, 0, DAY, 330, depth=.02)
    k.box((BAY_U0, BAY_Y - .16, z + .22), (BAY_U1, BAY_Y - .005, z + .24), 'graphite', GRAPHITE, only=['+z', '-z', '-y'])


def portal(k, name, to):
    """One casting, its splay to the leaves, and behind the lip of that a line of light that grazes them."""
    runs = name == 'L1'
    for a, b, col in zip(SECTION, SECTION[1:], TONES):
        if col:
            sweep(k, a, b, 'graphite', col)
    a, b = SECTION[17], SECTION[18]
    sweep(k, a, b, 'lamp', tuple(c * (.55 if runs else .16) for c in DAY))
    p = mouth(LAMP, .05)
    for (x0, y0), (x1, y1) in zip(p, p[1:]):
        p0, p1 = np.array([x0, y0]), np.array([x1, y1])
        long = float(np.linalg.norm(p1 - p0)); way = (p1 - p0) / long
        with k.frame((*((p0 + p1) / 2), (a[1] + b[1]) / 2), (*way, 0), (0, 0, 1)):
            k.light('area', (0, 0, .003), (0, -.55, 1), DAY, (4.2 if runs else 1.2) * long, size=long - .04, size_y=.016, spread=math.radians(165))
    for s in (-1, 1):
        for y in (.16, 1.86):
            k.screw(s * (HALF + .205), y, .058, .0085, EDGE)
    for x in (-.30, .30):
        k.screw(x, HEAD + .205, .058, .0085, EDGE)
    # let into the casting on the right: the way this car goes, and a place to put one's hand
    x, w, y0, y1, z = HALF + .207, .0355, 1.085, 1.40, .058
    o = rounded(x - w - .005, y0 - .005, x + w + .005, y1 + .005, .008, 5)
    k.sheet(offset(o, -.0022), z + .0005, 'graphite', INK)
    smooth(k, o, z + .0030, .0026, 'gloss', INK, .0012)
    f = z + .0030 + .0012
    k.sheet(rect(x - .0165, y0 + .055, x - .0150, y1 - .055), f, 'print', GREY)
    for y, word, here in ((y1 - .055, 'R' if runs else 'C', False), (y0 + .055, 'A01', True)):
        lit = here and runs
        k.sheet(rect(x - .0215, y - .0009, x - .0100, y + .0009), f, 'signal' if lit else 'print', ICE if lit else GREY)
        k.text(word, .016, 'print', WHITE if lit else GREY, font='latin', x=x - .0050, y=y - .0055, z=z + .0030)
    k.sheet(rect(x - .0185, y0 + .050, x - .0130, y0 + .060), f + .0006, 'signal', ICE if runs else AMBER)
    # the gap: a dark pit under it, and the guides the leaves go up in
    k.box((-HALF - .05, -.60, GAP[1] - .001), (HALF + .05, -.02, GAP[1]), 'graphite', GRAPHITE, only=['-z'])
    if not runs:
        k.sheet(rect(-1.02, -.6, 1.02, HEAD + .2), GAP[0], 'void', INK)


def sill(k):
    """Ribbed plates, and between them the slot into which the lower leaf goes; its upper edge then closes it."""
    for z1, z0 in ((.030, LEAF[1] + .0035), (LEAF[0] - .0035, GAP[1])):
        k.box((-HALF - .05, -.020, z0), (HALF + .05, .0024, z1), 'alloy', DARK_ALLOY, only=['+y', '+z', '-z'])
        n = max(1, int((z1 - z0 - .008) / .016))
        for i in range(n):
            w = z0 + (z1 - z0) * (i + .5) / n
            k.box((-HALF - .02, .0024, w - .0022), (HALF + .02, .0036, w + .0022), 'graphite', INK, only=['+y'])
    k.box((-HALF - .05, -.30, LEAF[1] + .0035), (HALF + .05, -.02, LEAF[1] + .0040), 'graphite', DEEP, only=['-z'])


def leaves(k, name, to):
    """Two slabs of armour; the plate on each leans out towards the seam, and that fold takes the light."""
    lean, flat, lip, wide = .030, .50, .034, HALF + .020
    for part, lo, hi, col in (('LiftUp', SEAM + .0026, HEAD + .024, UPPER), ('LiftLow', .0045, SEAM - .0026, LOWER)):
        up = part == 'LiftUp'
        with k.into(part if name == 'L1' else k.group):
            with k.at(z=LEAF[1]):
                z = -lean - .008
                k.sheet(rect(-wide, lo, wide, hi), z, 'graphite', IRON)
                a = HALF - .026
                fold = SEAM + flat if up else SEAM - flat
                h, c = HEAD - .026, CORNER - .026 * .586
                lines = [(SEAM + lip, a, 0.0), (fold, a, -lean), (h - c, a, -lean), (h, a - c, -lean)] if up else [(SEAM - lip, a, 0.0), (fold, a, -lean), (lo + .022, a, -lean)]
                armour(k, lines, z, col, up)
                # the channel at the seam, and this leaf's half of the bar that lies in it
                c0, c1 = (SEAM + .0026, SEAM + lip) if up else (SEAM - lip, SEAM - .0026)
                k.sheet(rect(-wide, c0, wide, c1), -.0175, 'graphite', DEEP)
                b0, b1 = (SEAM + .0026, SEAM + .0215) if up else (SEAM - .0215, SEAM - .0026)
                smooth(k, rect(-wide, b0, wide, b1), -.0015, .016, 'graphite', GRAPHITE, .0035)
                if up:
                    k.text(name, .092, 'print', (.085, .092, .098), font='light', align='l', x=-.560, y=SEAM + .085, z=-.0055)
                    k.text('A01  -  ' + to, .026, 'print', (.110, .118, .124), font='light', align='l', x=-.424, y=SEAM + .086, z=-.0055, spacing=1.08)
                    for s in (-1, 1):
                        k.screw(s * (HALF - .085), 1.60, -lean, .0085, EDGE)
                else:
                    k.sheet(rounded(-.070, SEAM - .0135, .070, SEAM - .0107, .0013, 3), -.0003, 'signal', tuple(v * .6 for v in (ICE if name == 'L1' else AMBER)))
            k.box((-wide, lo, LEAF[0]), (wide, hi, LEAF[1] - .0185), 'graphite', IRON, only=['+y', '-y', '+x', '-x', '-z'])


def armour(k, lines, foot, col, up):
    """Rows (y, half breadth, z) from the seam outwards; close where light falls off, with a narrow rim all round."""
    b, rows = .0024, []
    for (y0, a0, z0), (y1, a1, z1) in zip(lines, lines[1:]):
        n = max(1, math.ceil(abs(y1 - y0) / .16))
        rows += [(y0 + (y1 - y0) * i / n, a0 + (a1 - a0) * i / n, z0 + (z1 - z0) * i / n) for i in range(n)]
    rows.append(lines[-1])
    cols = lambda a: [-a, -a + .05, -a + .12, *np.linspace(-a + .30, a - .30, 4), a - .12, a - .05, a]
    flip = (lambda f: f) if up else (lambda f: f[::-1])
    pts = [(x, y, z) for y, a, z in rows for x in cols(a)]
    m, n = len(cols(1)), len(rows)
    k.mesh(pts, [flip((j * m + i, j * m + i + 1, (j + 1) * m + i + 1, (j + 1) * m + i)) for j in range(n - 1) for i in range(m - 1)], 'shell', col)
    s = 1 if up else -1
    edge = [(x, y, z) for (y, a, z), x in [(rows[0], x) for x in cols(rows[0][1])]] + [(a, y, z) for y, a, z in rows[1:]] + [(x, rows[-1][0], rows[-1][2]) for x in cols(rows[-1][1])[-2::-1]] + [(-a, y, z) for y, a, z in rows[-2:0:-1]]
    ends = {0: -s, n - 1: s}
    grown = []
    for x, y, z in edge:
        j = next(i for i, r in enumerate(rows) if abs(r[0] - y) < 1e-9)
        side = abs(abs(x) - rows[j][1]) < 1e-9
        grown.append((x + b * np.sign(x) * side, y + b * ends.get(j, 0), z - b))
    q = len(edge)
    for top, low, tone in ((edge, grown, tuple(v * 1.15 for v in col)), (grown, [(x, y, foot) for x, y, _ in grown], tuple(v * .5 for v in col))):
        k.mesh(top + low, [flip((q + i, q + (i + 1) % q, (i + 1) % q, i)) for i in range(q)], 'shell', tone)


def bench(k):
    """A slab let into the wall right of the doors, two pads on it, a pad to lean on."""
    z = BACK
    u0, u1 = DOORS[1][0] + HALF + OUT + .36, BAY_U1 - .10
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
