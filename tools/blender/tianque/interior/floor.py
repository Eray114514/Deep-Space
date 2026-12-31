"""Floor of the stores and of the gate: one level plane, large plates with
real joints, flush drains, few markings."""
from forge import *

W0 = 4.0 + .04                    # w where the stores begin in front of the gate


def seam(k, x0, y0, x1, y1, width=.022, col=INK):
    """A joint filled with dark sealant, flush with the floor."""
    if abs(x1 - x0) > abs(y1 - y0):
        o = rect(x0, y0 - width / 2, x1, y0 + width / 2)
    else:
        o = rect(x0 - width / 2, y0, x0 + width / 2, y1)
    k.sheet(o, .0008, 'print', col)


def drain(k, x, w0, w1, width=.24):
    """Slot drain: two long dark slots in a frame of steel. Short bars across
    it would flicker from where the game opens."""
    h = width / 2
    k.sheet(rect(x - h, w0, x + h, w1), .001, 'graphite', INK)
    for s in (-1, 1):
        k.box((x + s * h - .016, w0, -.01), (x + s * h + .016, w1, .004), 'steel', DARK_ALLOY, only=['+z', '+x', '-x'])
    k.box((x - .034, w0, 0), (x + .034, w1, .0034), 'grille', DARK_ALLOY, only=['+z', '+x', '-x'])
    n = max(1, round((w1 - w0) / 1.2))
    for i in range(n + 1):
        y = w0 + .06 + (w1 - w0 - .12) * i / n
        k.box((x - h, y - .06, 0), (x + h, y + .06, .0036), 'grille', DARK_ALLOY, only=['+z', '+y', '-y'])


def hatch(k, x, y, w, l):
    """Flush cover over the services under the floor: the joint round it, a
    thin frame of steel, its lifting points. The cover keeps the floor's coat."""
    o = cut(x - w / 2, y - l / 2, x + w / 2, y + l / 2, .22)
    k.sheet(o, .0010, 'print', INK, [offset(o, .034)])
    k.sheet(offset(o, .034), .0022, 'steel', DARK_ALLOY, [offset(o, .062)])
    seam(k, x, y - l / 2 + .06, x, y + l / 2 - .06)
    for s in (-1, 1):
        for t in (-1, 1):
            u, v = x + s * w * .25, y + t * (l / 2 - .22)
            k.plate(rounded(u - .13, v - .045, u + .13, v + .045, .02), .0045, .004, 'steel', DARK_ALLOY, .003, [rounded(u - .10, v - .022, u + .10, v + .022, .015)])
            k.sheet(rounded(u - .10, v - .022, u + .10, v + .022, .015), .0014, 'void', INK)


def cup(k, x, y):
    """Lashing point let into the floor."""
    k.lathe((x, y, 0), (0, 0, 1), [(.115, 0), (.112, .004), (.085, .004), (.080, .0012), (0, .0012)], 'steel', DARK_ALLOY, n=28)
    k.sheet(circle(x, y, .078, 24), .0016, 'void', INK)
    k.box((x - .078, y - .013, .0016), (x + .078, y + .013, .0036), 'steel', ALLOY, only=['+z', '+y', '-y'])


def guide(k, x, w0, w1, colour=ICE, watts=1.2):
    """Runway lamp set flush in the floor."""
    k.plate(rounded(x - .062, w0 - .035, x + .062, w1 + .035, .03), .004, .004, 'alloy', DARK_ALLOY, .003, [rounded(x - .024, w0, x + .024, w1, .02)])
    k.sheet(rounded(x - .024, w0, x + .024, w1, .02), .0012, 'lamp', tuple(c * .5 for c in colour))
    k.light('area', (x, (w0 + w1) / 2, .01), (0, 0, 1), colour, watts, size=.05, size_y=w1 - w0, spread=math.radians(160))


def build(k):
    with k.gate():
        with k.frame((0, 0, 0), (1, 0, 0), (0, 0, -1)):
            # local X right, local Y away from the eye: work in -w
            stores(k)
            passage(k)


def stores(k):
    y0, y1 = -STORES_W, -FRONT + .02
    half = 17.2
    # into the two recesses beside the gate
    for s in (-1, 1):
        for i in range(5):
            a, b = (s * (RING_U + (half - RING_U) * (i + j) / 5) for j in (0, 1))
            k.sheet(rect(min(a, b), y1, max(a, b), -BAY_BACK), 0, 'deck', DECK)
        seam(k, min(s * RING_U, s * half), y1, max(s * RING_U, s * half), y1)
    # three lanes: the way through in pale plates, the aisles, the stands
    lanes = [(-half, -12.9), (-12.9, -6.5), (-6.5, -2.4), (-2.4, 2.4), (2.4, 6.5), (6.5, 12.9), (12.9, half)]
    rows = 6
    for i, (a, b) in enumerate(lanes):
        tone = DECK_PALE if i == 3 else DECK
        length = (y1 - y0) / rows
        for j in range(rows):
            for q in range(5):
                k.sheet(rect(a, y0 + length * (j + q / 5), b, y0 + length * (j + (q + 1) / 5)), 0, 'deck', tone)
    for j in range(1, rows):
        y = y0 + (y1 - y0) * j / rows
        seam(k, -half, y, half, y)
    for x in (-12.9, -2.4, 2.4, 12.9):
        seam(k, x, y0, x, y1)
    for s in (-1, 1):
        for j in range(rows):
            a = y0 + (y1 - y0) * j / rows
            b = y0 + (y1 - y0) * (j + 1) / rows
            drain(k, s * 6.5, a + .03, b - .03)
        for j in range(rows):
            y = y0 + length * (j + .5)
            hatch(k, s * 4.55, y, 2.3, 1.55)
            for t in (-1, 1):
                cup(k, s * 6.02, y + t * 1.55)
        # one quiet line marks the walking lane
        k.sheet(rect(s * 2.52 - .03, y0, s * 2.52 + .03, y1), .0011, 'print', GREY)
        for j in range(9):
            y = y1 - 1.1 - j * 3.6
            guide(k, s * 2.86, y - .36, y + .36)
        for j in range(4):
            # stands, numbered at the corner
            c = -(8.0 + 6.28 * j)
            for e in (-1, 1):
                k.sheet(rect(min(s * 7.0, s * 12.6), c + e * 2.9 - .025, max(s * 7.0, s * 12.6), c + e * 2.9 + .025), .0011, 'print', GREY)
            k.text('%02d' % (j + 1), .52, 'print', GREY, font='latin', align='c', x=s * 7.6, y=c + 2.16)
    k.text('A01', 1.5, 'print', GREY, font='latin', align='c', x=0, y=-13.4)
    k.text('FLIGHT DECK', .26, 'print', GREY, font='light', align='c', x=0, y=-13.85, spacing=1.12)
    for j in range(3):
        chevron(k, 0, -7.4 + j * .62, 1.1, .20)


def chevron(k, x, y, w, t):
    k.sheet([(x - w / 2, y - .34), (x, y), (x, y + t), (x - w / 2, y - .34 + t)], .0011, 'print', GREY)
    k.sheet([(x, y), (x + w / 2, y - .34), (x + w / 2, y - .34 + t), (x, y + t)], .0011, 'print', GREY)


def passage(k):
    a = OPEN_U + .06
    y0, y1 = -FRONT + .02, -REAR
    # the threshold: a tread plate over the seal, then the lined floor
    k.sheet(rect(-a, y0, a, -LOCK_BACK), 0, 'tread', DARK_ALLOY)
    for y in (y0, -LOCK_BACK):
        k.box((-a, y - .035, -.01), (a, y + .035, .005), 'steel', ALLOY, only=['+z', '+y', '-y'])
    # the leaves run in this slot when the gate closes
    k.box((-a, -2.28, -.01), (a, -2.02, .0015), 'graphite', INK, only=['+z'])
    for y in (-2.30, -2.00):
        k.box((-a, y - .02, -.01), (a, y + .02, .005), 'steel', STEEL, only=['+z', '+y', '-y'])
    cuts = [-LOCK_BACK, .70, 2.61, y1 - .45]
    for p, q in zip(cuts, cuts[1:]):
        for c, d, tone in ((-a, -2.4, DECK), (-2.4, 2.4, DECK_PALE), (2.4, a, DECK)):
            for t in range(2):
                k.sheet(rect(c, p + (q - p) * t / 2, d, p + (q - p) * (t + 1) / 2), .004, 'deck', tone)
        seam_z(k, -a, q, a, q)
    for s in (-1, 1):
        seam_z(k, s * 2.4, cuts[0], s * 2.4, cuts[-1])
        guide_z(k, s * 2.86, .1, 1.3)
        guide_z(k, s * 2.86, 2.9, 3.9)
    k.sheet(rect(-a, y1 - .45, a, y1), .006, 'tread', DARK_ALLOY)
    k.box((-a, y1 - .03, -.01), (a, y1 + .03, .010), 'steel', ALLOY, only=['+z', '+y', '-y'])


def seam_z(k, *args):
    with k.at(z=.004):
        seam(k, *args)


def guide_z(k, *args):
    with k.at(z=.004):
        guide(k, *args)
