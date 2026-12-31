"""Ceiling of the stores: deep ribs, dark coffers, two rows of long lamps over
the way through and one over each row of stands, and the hoist rails."""
from forge import *

TOP = 11.0
HAUNCH = 1.79                                 # the racks end 1.9 under the ceiling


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
    """A box girder with a lower flange; its haunches rest on top of the racks."""
    s = [(-17.2, .02), (-17.2, HAUNCH), (-13.3, HAUNCH), (-12.5, 1.50), (12.5, 1.50), (13.3, HAUNCH), (17.2, HAUNCH), (17.2, .02)]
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
            # the way through is brightest before the gate and half asleep behind
            if 0 < i < 5:
                lamp(k, 3.74, z, 2.05, *((195, .78), (110, .56), (72, .42), (115, .60))[i - 1])
            # the bulkheads at either end leave room for half a lamp
            end = {0: -1.34, 5: 1.02}.get(i)
            lamp(k, 10.87, z + (end or 0), 2.75, 68 if end else 136, .55, 3 if end else 6, SHELF, SHELF, 142)


def lamp(k, x, z, drop, watts, gain, n=6, face=DAY, shine=COOL, spread=118):
    """A long luminaire on two hangers: a row of diffusers in one casting."""
    a, b = .56, .19 + .3883 * n
    for y in (z - b + .62, z + b - .62):
        for t in (-.34, .34):
            k.cyl((x + t, y, .1), (x + t, y, drop - .2), .022, 'alloy', DARK_ALLOY, n=8, caps=(False, False))
    o = cut(x - a, z - b, x + a, z + b, .10)
    k.plate(o, drop, .24, 'graphite', IRON_PALE, .03, [rect(x - a + .16, z - b + .16, x + a - .16, z + b - .16)])
    k.sheet(o[::-1], drop - .24, 'graphite', IRON)
    w, h = a - .19, (2 * b - .38) / n
    k.sheet(rect(x - a + .15, z - b + .15, x + a - .15, z + b - .15), drop - .045, 'graphite', INK)
    for i in range(n):
        y = z - b + .19 + h * (i + .5)
        k.sheet(rect(x - w, y - h / 2 + .025, x + w, y + h / 2 - .025), drop - .040, 'lamp', tuple(c * gain for c in face))
    k.light('area', (x, z, drop + .02), (0, 0, 1), shine, watts, size=2 * w, size_y=2 * b - .4, spread=math.radians(spread))


def services(k):
    """Cable tray and two pipes between the lamps, in the upper dark. The pair
    ends in a junction box short of the gate, the single one in the wall."""
    y0, y1 = -184 - STORES_W + .57, -184 - WALL
    for x, r in ((6.05, .16), (6.50, .16), (13.30, .20)):
        tone = ('graphite', IRON) if r < .2 else ('alloy', DARK_ALLOY)
        end = y1 - 1.95 if r < .2 else y1
        k.cyl((x, y0, .72), (x, end, .72), r, *tone, n=16, caps=(False, False))
        for i in range(12):
            y = y0 + 1.5 + 3 * i
            if y < end - .3:
                k.cyl((x, y - .05, .72), (x, y + .05, .72), r + .025, 'graphite', IRON_PALE, n=16)
        # a flange wherever it goes through a girder or into a wall
        for y, w in [(-190 - 6 * i, .27) for i in range(5)] + [(y0, .05), (end, .06)]:
            k.cyl((x, y - w, .72), (x, y + w, .72), r + .075, 'graphite', IRON_PALE, n=20)
    x0, x1, z0, z1 = 5.70, 6.85, y1 - 1.95, y1 - 1.05
    k.cbox((x0, z0, .02), (x1, z1, 1.10), 'graphite', IRON, .04, skip=('-z',))
    k.plate(cut(x0 + .10, z0 + .10, x1 - .10, z1 - .10, .10), 1.13, .03, 'graphite', IRON_PALE, .012)
    for x in (x0 + .19, x1 - .19):
        for y in (z0 + .19, z1 - .19):
            k.screw(x, y, 1.13, .02)


def rail(k):
    """Crane rail over the stands: an I section with a pale running edge. It
    hangs in a clamp under every girder and stops short of the bulkheads, with
    a plate and a buffer across either end."""
    x, y0, y1 = 8.755, -217.5, -188.35
    k.cbox((x - .10, y0, 1.60), (x + .10, y1, 3.05), 'graphite', IRON, .02, skip=('-z',))
    k.cbox((x - .24, y0, 1.60), (x + .24, y1, 1.68), 'graphite', IRON, .02)
    k.cbox((x - .34, y0, 3.05), (x + .34, y1, 3.22), 'graphite', IRON_PALE, .025)
    k.box((x - .24, y0 + .2, 3.22), (x + .24, y1 - .2, 3.224), 'alloy', DARK_ALLOY, only=['+z'])
    for i in range(5):
        z = -190 - 6 * i
        k.cbox((x - .42, z - .34, 1.58), (x + .42, z + .34, 1.76), 'graphite', IRON_PALE, .03, skip=('-z',))
        for t in (-1, 1):
            # a web plate either side carries the clamp down to the rail
            k.cbox((x + t * .19 - .09, z - .03, 1.70), (x + t * .19 + .09, z + .03, 3.06), 'graphite', IRON, .012)
            for u in (-.22, .22):
                k.screw(x + t * .33, z + u, 1.76, .026)
    for y, t in ((y0, -1), (y1, 1)):
        a, b = sorted((y, y + t * .06))
        k.cbox((x - .40, a, 1.62), (x + .40, b, 3.30), 'graphite', IRON_PALE, .02)
        for u in (-1, 1):
            k.cyl((x + u * .24, y - t * .34, 3.02), (x + u * .24, y, 3.02), .07, 'seal', RUBBER, n=16)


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
