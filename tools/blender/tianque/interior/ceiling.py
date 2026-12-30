"""Ceiling of the stores: deep ribs, dark coffers, two rows of long lamps over
the way through and one over each row of stands, and the hoist rails."""
from forge import *

TOP = 11.0


def build(k):
    with k.into('Stores'):
        # local X as in the berth, local Y along +z, local Z down into the room
        with k.frame((0, -22 + TOP, 0), (1, 0, 0), (0, 0, 1)):
            k.sheet(rect(-17.3, -184 - STORES_W, 17.3, -184), .02, 'graphite', INK)
            for i in range(6):
                coffer(k, -187 - 6 * i, i)
            for i in range(5):
                rib(k, -190 - 6 * i)
            for s in (None, 'x'):
                with k.at(mirror=s):
                    rail(k)
                    services(k)
            hoist(k, 8.755, -196.2)
            hoist(k, -8.755, -208.8)


def rib(k, z):
    """A box girder with a lower flange; its haunches come down at the racks."""
    s = [(-17.2, .02), (-17.2, 2.30), (-13.2, 2.30), (-11.6, 1.50), (11.6, 1.50), (13.2, 2.30), (17.2, 2.30), (17.2, .02)]
    for side in (-1, 1):
        for (x0, y0), (x1, y1) in zip(s[1:6], s[2:7]):
            q = z + side * .24
            k.face([(x0, q, .02), (x1, q, .02), (x1, q, y1), (x0, q, y0)], (0, side, 0), 'graphite', IRON)
    for (x0, y0), (x1, y1) in zip(s[1:6], s[2:7]):
        k.poly([(x0, z - .40, y0 + .10), (x1, z - .40, y1 + .10), (x1, z + .40, y1 + .10), (x0, z + .40, y0 + .10)], 'graphite', IRON_PALE)
        for side in (-1, 1):
            q = z + side * .40
            pts = [(x0, q, y0), (x1, q, y1), (x1, q, y1 + .10), (x0, q, y0 + .10)]
            k.face(pts, (0, side, 0), 'graphite', IRON_PALE)
            pts = [(x0, z + side * .24, y0), (x1, z + side * .24, y1), (x1, q, y1), (x0, q, y0)]
            k.face(pts, (0, 0, -1), 'graphite', IRON)


def coffer(k, z, i):
    for x0, x1 in ((-12.4, -8.0), (-7.4, -5.0), (5.0, 7.4), (8.0, 12.4)):
        k.plate(cut(x0, z - 2.5, x1, z + 2.5, .3), .16, .12, 'graphite', IRON, .03)
    # return air over the middle
    k.plate(rect(-2.3, z - 2.5, 2.3, z + 2.5), .30, .26, 'graphite', IRON, .03, [cut(-1.8, z - 2.1, 1.8, z + 2.1, .3)])
    k.sheet(rect(-1.9, z - 2.2, 1.9, z + 2.2), .06, 'void', INK)
    for j in range(13):
        y = z - 1.92 + .32 * j
        with k.at(0, y, .24, rx=.6):
            k.box((-1.8, -.13, -.012), (1.8, .13, .012), 'graphite', IRON, only=['+z', '-z', '+y', '-y'])
    for s in (None, 'x'):
        with k.at(mirror=s):
            if 0 < i < 5:
                lamp(k, 3.74, z, 2.05, 160, .78)
            lamp(k, 10.87, z, 2.75, 80, .6)


def lamp(k, x, z, drop, watts, gain):
    """A long luminaire on two hangers: six diffusers in one casting."""
    a, b = .56, 2.52
    for y in (z - 1.9, z + 1.9):
        for t in (-.34, .34):
            k.cyl((x + t, y, .1), (x + t, y, drop - .2), .022, 'alloy', DARK_ALLOY, n=8, caps=(False, False))
    o = cut(x - a, z - b, x + a, z + b, .10)
    k.plate(o, drop, .24, 'graphite', IRON_PALE, .03, [rect(x - a + .16, z - b + .16, x + a - .16, z + b - .16)])
    k.sheet(o[::-1], drop - .24, 'graphite', IRON)
    w, h = a - .19, (2 * b - .38) / 6
    k.sheet(rect(x - a + .15, z - b + .15, x + a - .15, z + b - .15), drop - .045, 'graphite', INK)
    for i in range(6):
        y = z - b + .19 + h * (i + .5)
        k.sheet(rect(x - w, y - h / 2 + .025, x + w, y + h / 2 - .025), drop - .040, 'lamp', tuple(c * gain for c in DAY))
    k.light('area', (x, z, drop + .02), (0, 0, 1), COOL, watts, size=2 * w, size_y=2 * b - .4, spread=math.radians(165))


def services(k):
    """Cable tray and two pipes between the lamps, in the upper dark."""
    y0, y1 = -184 - STORES_W, -184
    for x, r in ((6.05, .16), (6.50, .16), (13.9, .20)):
        k.cyl((x, y0, .72), (x, y1, .72), r, 'graphite' if r < .2 else 'alloy', IRON if r < .2 else DARK_ALLOY, n=16, caps=(False, False))
        for i in range(12):
            y = y0 + 1.5 + 3 * i
            k.cyl((x, y - .05, .72), (x, y + .05, .72), r + .025, 'graphite', IRON_PALE, n=16)


def rail(k):
    """Crane rail over the stands: an I section with a pale running edge."""
    x, y0, y1 = 8.755, -217.5, -186.5
    k.cbox((x - .10, y0, 1.5), (x + .10, y1, 3.05), 'graphite', IRON, .02, skip=('-z',))
    k.cbox((x - .34, y0, 3.05), (x + .34, y1, 3.22), 'graphite', IRON_PALE, .025)
    k.box((x - .24, y0 + .2, 3.22), (x + .24, y1 - .2, 3.224), 'alloy', DARK_ALLOY, only=['+z'])


def hoist(k, x, z):
    """Closed carriage under the rail, its grab drawn up."""
    k.cbox((x - .62, z - 1.5, 2.86), (x - .36, z + 1.5, 3.95), 'graphite', IRON_PALE, .05)
    k.cbox((x + .36, z - 1.5, 2.86), (x + .62, z + 1.5, 3.95), 'graphite', IRON_PALE, .05)
    k.cbox((x - .56, z - 1.42, 3.36), (x + .56, z + 1.42, 3.90), 'graphite', IRON, .05)
    k.plate(cut(x - .44, z - 1.2, x + .44, z + 1.2, .14), 3.93, .03, 'shell', SLATE, .012)
    for t in (-1, 1):
        k.cyl((x, z + t * .8, 3.9), (x, z + t * .8, 4.28), .055, 'alloy', ALLOY, n=16)
    k.cbox((x - .5, z - 1.25, 4.24), (x + .5, z + 1.25, 4.44), 'graphite', IRON_PALE, .04)
    for t in (-1, 1):
        for u in (-1, 1):
            k.cbox((x + t * .42 - .05, z + u * 1.1 - .07, 4.40), (x + t * .42 + .05, z + u * 1.1 + .07, 4.62), 'alloy', DARK_ALLOY, .015)
    for t in (-1, 1):
        k.sheet(rect(x - .3, z + t * 1.32 - .02, x + .3, z + t * 1.32 + .02), 3.905, 'lamp', tuple(c * .4 for c in ICE))
