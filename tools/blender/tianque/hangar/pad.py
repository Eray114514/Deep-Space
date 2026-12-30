"""The deck: large plates with real joints, the pad, few and thin markings.

Drawn with X = berth x and Y = -z, so Y grows from the door inwards."""
from deckplan import *
from floor import seam

ACROSS = [-61.4, -52, -35, -21, -7, 7, 21, 35, 52, 61.4]
COAT = (.036, .038, .042)         # dark coating of the whole deck; the pad is a step lighter
OCTAGON = cut(-17, 94 - 32, 17, 94 + 32, 7)


def build(k):
    with k.deck():
        with k.lying():
            plates(k)
            pad(k)
            lanes(k)
            services(k)


def plates(k):
    rows = [10.0, 16.0, 29.0, 42.0, 55.0, 68.0, 81.0, 94.0, 107.0, 120.0, 133.0, 146.0, 159.0, 178.0]
    for a, b in zip(ACROSS, ACROSS[1:]):
        for c, d in zip(rows, rows[1:]):
            cell = rect(a, c, b, d)
            if abs(a + b) < 30 and d > 62 and c < 126:
                for part in _outside(cell):
                    k.sheet(part, 0, 'deck', COAT)
            else:
                k.sheet(cell, 0, 'deck', COAT)
    for y in rows[1:-1]:
        for s in (-1, 1):
            inner = 17.0 if 62 < y < 126 else 0
            if inner and (y < 69 or y > 119):
                inner = 17 - (7 - min(y - 62, 126 - y))
            seam(k, s * max(inner, 0), y, s * 61.4, y, .035)
    for x in ACROSS[1:-1]:
        for y0, y1 in ((10, 178),) if abs(x) > 17 else ((10, 62), (126, 178)):
            seam(k, x, y0, x, y1, .035)
    # curb along the walls
    for s in (-1, 1):
        k.box((s * 61.4 - .12, 10, 0), (s * 61.4 + .12, 178, .16), 'graphite', IRON, skip=('-z',))


def _outside(cell):
    """The convex pieces of a rectangle that lie outside the pad."""
    out, rest = [], cell
    n = len(OCTAGON)
    for i in range(n):
        (ax, ay), (bx, by) = OCTAGON[i], OCTAGON[(i + 1) % n]
        side = lambda p: (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax)
        away, rest = _halve(rest, lambda p: -side(p)), _halve(rest, side)
        if len(away) > 2:
            out.append(away)
        if len(rest) < 3:
            break
    return out


def _halve(points, f):
    out = []
    for i, q in enumerate(points):
        p = points[i - 1]
        a, b = f(p), f(q)
        if a * b < -1e-9:
            t = a / (a - b)
            out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
        if b >= -1e-9:
            out.append(q)
    return out


def ring(k, outline, inner, z, fin, col):
    k.sheet(outline, z, fin, col, [inner])


def lens(k, x, y0, y1, colour=ICE, gain=.5, watts=8, w=.07):
    """A lamp set flush in the deck, along Y."""
    k.sheet(rounded(x - w - .05, y0 - .06, x + w + .05, y1 + .06, .05), .003, 'alloy', DARK_ALLOY, [rounded(x - w, y0, x + w, y1, .03)])
    k.sheet(rounded(x - w, y0, x + w, y1, .03), .002, 'lamp', tuple(c * gain for c in colour))
    k.light('area', (x, (y0 + y1) / 2, .03), (0, 0, 1), colour, watts, size=2 * w, size_y=y1 - y0, spread=math.radians(170))


def pad(k):
    # groove with a lamp in it, its own steel edges, then the paler plates
    k.sheet(OCTAGON, .001, 'graphite', INK, [offset(OCTAGON, .42)])
    for d in (0, .36):
        ring(k, offset(OCTAGON, d), offset(OCTAGON, d + .06), .004, 'steel', ALLOY)
    a, b = offset(OCTAGON, .17), offset(OCTAGON, .25)
    n = len(a)
    for i in range(n):
        p, q, r, s = (np.array(v) for v in (a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
        L = np.linalg.norm(q - p)
        m = max(1, round(L / 6))
        for j in range(m):
            t0, t1 = (j + .06) / m, (j + .94) / m
            face = [p + (q - p) * t0, p + (q - p) * t1, s + (r - s) * t1, s + (r - s) * t0]
            k.sheet([tuple(v) for v in face], .003, 'lamp', tuple(c * .5 for c in ICE))
            mid, along = sum(face) / 4, (q - p) / L
            k.lights.append(dict(kind='area', pos=k.world((*mid, .04)), aim=k.world_dir((0, 0, 1)), colour=ICE, power=22, size=L / m * .88, size_y=.08,
                                 spread=math.radians(170), group='main', blend=.3, across=k.world_dir((*along, 0))))
    top = offset(OCTAGON, .42)
    for x0, x1 in ((-17, -5.6), (-5.6, 5.6), (5.6, 17)):
        for y0, y1 in split(62, 126, (1, 1, 1, 1, 1, 1)):
            cell = top
            for f in (lambda p: p[0] - x0, lambda p: x1 - p[0], lambda p: p[1] - y0, lambda p: y1 - p[1]):
                cell = _halve(cell, f)
            if len(cell) > 2:
                k.sheet(cell, .002, 'deck', DECK)
    with k.at(z=.002):
        for x in (-5.6, 5.6):
            seam(k, x, 62.5, x, 125.5, .03)
        for y0, y1 in split(62, 126, (1, 1, 1, 1, 1, 1))[1:]:
            edge = 16.5 if 69.5 < y0 < 118.5 else 16.5 - (7 - min(y0 - 62, 126 - y0))
            seam(k, -edge, y0, edge, y0, .03)
        for x in (-14, -8.4, -2.8, 2.8, 8.4, 14):
            for y in np.arange(67.3, 125, 5.35):
                if abs(x) + max(62 + 9 - y, y - 126 + 9, 0) < 17:
                    socket(k, x, y)
        # number of the berth, once, at the corner a pilot sees first
        k.text('A01', 2.1, 'print', WHITE, font='latin', align='l', x=-14.6, y=118.4 - 47.6)
        k.text('FLIGHT DECK', .5, 'print', WHITE, font='light', align='l', x=-14.6, y=69.7, spacing=1.1)
    # the one coloured line: stay outside while she runs up
    ring(k, offset(OCTAGON, -1.5), offset(OCTAGON, -1.36), .0022, 'print', OCHRE)


def socket(k, x, y):
    """Tie-down point: a dished cup with a bar across it."""
    k.sheet(circle(x, y, .19, 20), .0015, 'alloy', DARK_ALLOY, [circle(x, y, .15, 20)])
    k.sheet(circle(x, y, .15, 20), .001, 'graphite', INK)
    k.box((x - .15, y - .022, 0), (x + .15, y + .022, .004), 'steel', ALLOY, only=['+z', '+y', '-y'])


def lanes(k):
    # the walk from the gate to the ramp
    for s in (-1, 1):
        for y in np.arange(130.5, 176, 5.2):
            lens(k, s * 2.9, y, y + 1.5)
        k.sheet(rect(s * 2.5 - .05, 128, s * 2.5 + .05, 178), .0022, 'print', GREY)
        # the way out
        for y in np.arange(14.0, 60, 7.5):
            lens(k, s * 17.0, y, y + 2.2, DAY, .5, 26, .09)
        k.sheet(rect(s * 17.6 - .07, 11, s * 17.6 + .07, 61), .0022, 'print', GREY)
        k.sheet(rect(s * 36.4 - .06, 12, s * 36.4 + .06, 176), .0022, 'print', GREY)
    for y in np.arange(13.0, 60, 6.0):
        k.sheet(rect(-.08, y, .08, y + 3.0), .0022, 'print', GREY)


def services(k):
    # covers over the service trenches, either side of the pad
    for s in (-1, 1):
        x = s * 27.5
        k.sheet(rect(x - .95, 12, x + .95, 176), .001, 'graphite', INK)
        for e in (-1, 1):
            k.sheet(rect(x + e * .9 - .05, 12, x + e * .9 + .05, 176), .004, 'steel', ALLOY)
        for y0, y1 in split(12, 176, [1] * 41):
            k.sheet(rect(x - .83, y0 + .02, x + .83, y1 - .02), .003, 'tread', DARK_ALLOY)
        # flush hatches for power, air and coolant
        for j, y in enumerate((72, 84, 104, 116)):
            hatch(k, s * 21.6, y, ('POWER', 'AIR', 'COOLANT', 'DATA')[j])


def hatch(k, x, y, name):
    o = cut(x - 1.3, y - .8, x + 1.3, y + .8, .22)
    k.sheet(o, .003, 'alloy', DARK_ALLOY, [offset(o, .06)])
    k.sheet(offset(o, .06), .0015, 'graphite', INK, [offset(o, .085)])
    k.sheet(offset(o, .085), .003, 'graphite', IRON_PALE)
    k.sheet(rounded(x + .55, y - .12, x + 1.0, y + .12, .05), .0042, 'graphite', INK)
    k.box((x + .6, y - .02, 0), (x + .95, y + .02, .008), 'steel', ALLOY, only=['+z', '+y', '-y'])
    with k.at(z=.003):
        k.text(name, .17, 'print', WHITE, font='latin', align='l', x=x - 1.05, y=y - .55)
