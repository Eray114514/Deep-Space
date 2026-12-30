"""The port's own freight: one family of cases with the same corner castings,
so they stack, lock onto a shelf and ride on a carrier. Each is modelled
standing on y = 0 round the middle of its front edge, front towards +Z."""
from forge import *

CASTING = .17


def case(k, w, h, d, tone=PANEL, seed=0, back=False):
    """Closed freight case, w wide, h high and d deep (local z -d..0)."""
    b = .06                                       # the feet: room for a fork
    e = .05
    k.cbox((-w / 2 + e, b, -d + e), (w / 2 - e, h - e, -e), 'graphite', INK, .01, skip=('-y',))
    faces = [((0, 0, 0), (1, 0, 0), w, 'front'), ((w / 2, 0, -d / 2), (0, 0, -1), d, 'side'), ((-w / 2, 0, -d / 2), (0, 0, 1), d, 'side')]
    if back:
        faces.append(((0, 0, -d), (-1, 0, 0), w, 'side'))
    for origin, along, span, kind in faces:
        with k.frame(origin, along, (0, 1, 0)):
            frame(k, span, h, b)
            if kind == 'front':
                front(k, span, h, b, tone, seed)
            else:
                side(k, span, h, b, tone)
    with k.frame((0, h, -d / 2), (1, 0, 0), (0, 0, -1)):
        lid(k, w, d, tone)


def frame(k, w, h, b):
    """Corner castings, posts and rails of one face."""
    c = CASTING
    for s in (None, 'x'):
        with k.at(mirror=s):
            x = w / 2
            for y0, y1 in ((0, c + .03), (h - c, h)):
                o = [(x - c, y0), (x, y0), (x, y1), (x - c, y1)]
                k.plate(o, 0, .05, 'graphite', IRON_PALE, .014, [slot(x - c * .68, x - c * .32, (y0 + y1) / 2, .022, 5)])
                k.sheet(rect(x - c * .9, y0 + .02, x - c * .1, y1 - .02), -.03, 'void', INK)
            k.plate([(x - .085, c + .03), (x, c + .03), (x, h - c), (x - .085, h - c)], -.012, .04, 'graphite', IRON, .012)
    k.plate(rect(-w / 2 + c, b, w / 2 - c, c), -.012, .04, 'graphite', IRON, .012)
    k.plate(rect(-w / 2 + c, h - .10, w / 2 - c, h), -.012, .04, 'graphite', IRON, .012)


def side(k, w, h, b, tone):
    """Pressed panels with a stiffening rib between them."""
    x0, x1, y0, y1 = -w / 2 + .10, w / 2 - .10, CASTING + .015, h - .115
    n = max(1, round((x1 - x0) / 1.0))
    s = (x1 - x0) / n
    for i in range(n):
        o = cut(x0 + s * i + .03, y0 + .02, x0 + s * (i + 1) - .03, y1 - .02, .07)
        k.plate(o, -.030, .03, 'shell', tone, .010)
        k.plate(offset(o, .085), -.022, .010, 'shell', tone, .008)


def front(k, w, h, b, tone, seed):
    x0, x1, y0, y1 = -w / 2 + .10, w / 2 - .10, CASTING + .015, h - .115
    m = .11
    wide = w > 2.4
    leaves = [(x0 + .02, -m), (m, x1 - .02)] if w > 1.2 else [(x0 + .02, x1 - .30)]
    c = 0 if w > 1.2 else (x1 - .15)
    for i, (a, z) in enumerate(leaves):
        o = cut(a, y0 + .02, z, y1 - .02, .06)
        k.plate(o, -.022, .035, 'shell', tone, .010)
        inner = offset(o, .075)
        if wide:
            k.pocket(inner, -.0218, .018, 'shell', tone, bevel=.012)
        else:
            k.plate(inner, -.015, .010, 'shell', tone, .008)
    # the lock column: two bolts and one flush handle
    k.plate(rect(c - m + .02, y0, c + m - .02, y1), -.030, .03, 'graphite', IRON, .008)
    k.cyl((c, y0 + .05, -.012), (c, y1 - .05, -.012), .016, 'alloy', DARK_ALLOY, n=12)
    for y in (y0 + .16, y1 - .16):
        k.cbox((c - .055, y - .045, -.03), (c + .055, y + .045, .004), 'graphite', IRON_PALE, .008)
    ym = y0 + (y1 - y0) * .46
    k.cbox((c - .062, ym - .13, -.03), (c + .062, ym + .13, .002), 'graphite', IRON_PALE, .010)
    k.cbox((c - .018, ym - .10, .002), (c + .018, ym + .08, .020), 'alloy', ALLOY, .006)
    k.sheet(circle(c, ym + .108, .008, 10), .0025, 'signal', tuple(q * .7 for q in (GREEN if seed % 5 else ICE)))
    # a document plate and the number
    a, z = leaves[-1]
    code = f'TQ {1040 + seed * 37 % 900}'
    k.text(code, .085, 'print', WHITE if tone[0] < .2 else IRON, font='latin', align='l', x=a + .13, y=y1 - .235, z=-.012)
    px = a + .13
    k.plate(rounded(px, y1 - .37, px + .24, y1 - .27, .01), -.010, .008, 'gloss', INK, .002)
    for j in range(2):
        k.sheet(rect(px + .015, y1 - .300 - .026 * j, px + .16 - .05 * j, y1 - .292 - .026 * j), -.0094, 'print', GREY)
    if seed % 4 == 1:
        # one quiet stripe marks goods for the ship
        k.sheet(rect(a + .02, y0 + .14, z - .02, y0 + .17), -.0140 if not wide else -.0212, 'print', OCHRE)


def lid(k, w, d, tone):
    k.plate(rect(-w / 2 + .02, -d / 2 + .02, w / 2 - .02, d / 2 - .02), -.010, .03, 'graphite', IRON, .010)
    o = cut(-w / 2 + .20, -d / 2 + .20, w / 2 - .20, d / 2 - .20, .10)
    k.plate(o, .004, .014, 'shell', tone, .010)
    for s in (-1, 1):
        k.plate(rounded(s * (w / 2 - .11) - .03, -.16, s * (w / 2 - .11) + .03, .16, .02), -.006, .004, 'gloss', INK, .002)


def cylinders(k, w, h, d, seed=0):
    """Pressure bottles standing in an open cradle."""
    for y0, y1 in ((0, .16), (h * .56, h * .56 + .09)):
        k.cbox((-w / 2, y0, -d), (w / 2, y1, 0), 'graphite', IRON, .014)
    for s in (-1, 1):
        for z in (-.05, -d + .05):
            k.cbox((s * (w / 2 - .05) - .04, .16, z - .04), (s * (w / 2 - .05) + .04, h * .56, z + .04), 'graphite', IRON_PALE, .010)
    n = max(2, round(w / .52))
    r = min(.21, w / n / 2 - .02)
    for i in range(n):
        x = -w / 2 + w * (i + .5) / n
        for j, z in enumerate((-d * .28, -d * .72)):
            tone = (PANEL, SLATE, PANEL, PALE)[(i + seed) % 4]
            k.lathe((x, .16, z), (0, 1, 0), [(r * .9, 0), (r, .04), (r, h * .74), (r * .93, h * .80), (r * .62, h * .87), (r * .34, h * .895), (r * .34, h * .95), (.0, h * .95)], 'shell', tone, 24)
            k.cyl((x, .16 + h * .30, z), (x, .16 + h * .33, z), r + .003, 'print', OCHRE if (i + seed) % 4 == 3 else IRON, n=24)
            k.cbox((x - .035, .16 + h * .93, z - .035), (x + .035, .16 + h * .99, z + .035), 'alloy', DARK_ALLOY, .008)
    k.text('INERT / N2', .055, 'print', GREY, font='latin', align='l', x=-w / 2 + .12, y=.052, z=0)


def trays(k, w, d, count, seed=0):
    """Flat spares in shallow drawers, not all of them full depth."""
    y = 0
    for j in range(count):
        h = (.34, .26, .34)[(j + seed) % 3]
        z = -.05 * ((j * 2 + seed) % 3)
        k.cbox((-w / 2, y + .02, -d), (w / 2, y + h, z), 'graphite', IRON, .016)
        o = cut(-w / 2 + .06, y + .055, w / 2 - .06, y + h - .035, .04)
        k.plate(o, z + .012, .012, 'shell', (SLATE, PANEL, SLATE, PANEL)[(j + seed) % 4], .006, [rounded(-.30, y + .10, .30, y + .17, .02)])
        k.sheet(rect(-.32, y + .09, .32, y + .18), z + .0005, 'void', INK)
        k.sheet(rect(w / 2 - .42, y + h - .10, w / 2 - .16, y + h - .085), z + .0128, 'print', GREY)
        y += h


def carrier(k, length=3.5, width=1.75):
    """Driverless carrier: a flat plinth with rounded ends, its wheels inside.
    It drives along Z, front towards +Z, and lies round the origin."""
    a, b, c = width / 2, length / 2, .34
    foot = [(a, -b + c), (a, b - c), (a - c, b), (-a + c, b), (-a, b - c), (-a, -b + c), (-a + c, -b), (a - c, -b)]
    with k.frame((0, 0, 0), (1, 0, 0), (0, 0, -1)):
        k.plate(offset([(x, y) for x, y in cut(-a, -b, a, b, c)], .05), .10, .06, 'graphite', INK, .01)
        o = cut(-a, -b, a, b, c)
        k.plate(o, .36, .25, 'graphite', IRON_PALE, .035)
        k.plate(offset(o, .10), .375, .02, 'graphite', IRON, .012)
        for x in (-a + .30, a - .30):
            k.plate(rounded(x - .07, -b + .5, x + .07, b - .5, .03), .385, .012, 'seal', RUBBER, .004)
    # a band of light round the nose says which way it goes
    for z, col in ((b, ICE), (-b, RED)):
        s = 1 if z > 0 else -1
        k.poly([(-(a - c) * s, .235, z + .0015 * s), ((a - c) * s, .235, z + .0015 * s), ((a - c) * s, .262, z + .0015 * s), (-(a - c) * s, .262, z + .0015 * s)], 'lamp', tuple(q * (.5 if s > 0 else .22) for q in col))
    k.light('area', (0, .25, b + .02), (0, -.3, 1), ICE, 5, size=1.0, size_y=.04, spread=math.radians(150))
    for s in (-1, 1):
        k.cyl((s * (a - .14), .36, b - .14), (s * (a - .14), .43, b - .14), .055, 'gloss', INK, n=20)


def build(k):
    """What stands on the floor beside the way through. Five of the eight
    places are taken; the rest wait for the next ship."""
    with k.into('Stores'):
        for s in (-1, 1):
            for i, load in enumerate(STANDS[s]):
                # local X along the axis, front towards the way through
                z = -192 - 6.28 * i
                with k.frame((s * 7.75, -22, z), (0, 0, s), (0, 1, 0)):
                    for item in load:
                        kind, x, y, back, args = item
                        with k.at(x, y, -back):
                            if kind == 'case':
                                case(k, *args, back=True)
                            elif kind == 'bottles':
                                cylinders(k, *args)
                            else:
                                with k.at(0, 0, -1.0, ry=math.pi / 2):
                                    carrier(k)


STANDS = {
    -1: [
        [('case', -1.0, 0, .25, (2.4, 1.5, 1.9, PANEL, 3)), ('case', 1.45, 0, .25, (1.7, 1.1, 1.9, SLATE, 6)), ('case', -.9, 1.5, .35, (1.7, 1.1, 1.7, SLATE, 9)), ('case', 0, 0, 2.9, (3.4, 1.9, 1.9, SLATE, 4))],
        [('bottles', -1.3, 0, .3, (1.7, 1.7, .95, 1)), ('case', 1.2, 0, .3, (1.7, 1.5, 1.9, PANEL, 13))],
        [('carrier', .2, 0, .3, ()), ('case', .2, .385, .42, (2.7, 1.5, 1.5, PANEL, 5))],
        [],
    ],
    1: [
        [('case', .4, 0, 2.2, (3.4, 1.9, 1.9, SLATE, 7)), ('case', -.55, 0, .2, (1.7, 1.1, 1.6, PANEL, 8))],
        [('carrier', -.2, 0, .3, ())],
        [('case', -1.0, 0, .3, (2.4, 1.5, 1.9, SLATE, 17)), ('case', 1.4, 0, .3, (1.7, 1.5, 1.9, PANEL, 10)), ('case', 1.4, 1.5, .3, (1.7, 1.1, 1.9, SLATE, 12))],
        [('bottles', .8, 0, .4, (2.1, 1.7, .95, 2)), ('case', -1.2, 0, .4, (1.7, 1.1, 1.7, PANEL, 21))],
    ],
}
