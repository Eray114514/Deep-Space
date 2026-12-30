"""The bulkhead either side of the gate."""
from forge import *


def build(k):
    with k.gate():
        for side in (None, 'x'):
            with k.at(mirror=side):
                wall(k, side is None)


def wall(k, right):
    z = WALL
    u0, u1 = RING_U + .02, WALL_U
    b0, b1 = BAY_U0, BAY_U1
    # jambs of the recess and the lintel over it
    k.field([rect(u0, .02, b0, BAY_Y), rect(b1, .02, u1, BAY_Y)], z, .05, 'shell', PANEL, gap=.012, bevel=.010)
    k.field([rect(u0, BAY_Y, 9.90, 3.86), rect(9.90, BAY_Y, 14.10, 3.86), rect(14.10, BAY_Y, u1, 3.86)], z, .05, 'shell', PALE, gap=.012, bevel=.010)
    # upper level: a band of dark glazing between two pale fields
    lo, hi = 4.02, 5.66
    cells = [rect(u0, 5.78, 9.90, 7.86), rect(9.90, 5.78, 14.10, 7.86), rect(14.10, 5.78, u1, 7.86)]
    k.field(cells, z, .05, 'shell', [PALE, PALE, PALE], gap=.014, bevel=.010)
    k.field([rect(u0, 7.98, 12.0, WALL_Y), rect(12.0, 7.98, u1, WALL_Y)], z - .10, .05, 'shell', SLATE, gap=.014, bevel=.010)
    k.sheet(rect(u0 - .3, .0, b0 - .01, BAY_Y), z - .051, 'graphite', INK)
    k.sheet(rect(b1 + .01, .0, u1, BAY_Y), z - .051, 'graphite', INK)
    k.sheet(rect(u0 - .3, BAY_Y + .01, u1, lo - .01), z - .051, 'graphite', INK)
    k.sheet(rect(u0 - .3, hi + .01, u1, WALL_Y), z - .151, 'graphite', INK)
    window(k, u0 + .10, u1, lo, hi, z, right)
    # light shelf over the recess: washes the desk front and the floor
    with k.overhead(BAY_Y - .004, z - .16):
        k.channel_light(b0 + .3, -.05, b1 - .3, .05, 0, DAY, 420, depth=.03)
    for w0, w1 in ((BAY_BACK, z - .23), (z - .09, z)):
        k.box((b0, BAY_Y - .004, w0), (b1, BAY_Y, w1), 'graphite', GRAPHITE, only=['-y'])
    for x0, x1 in ((b0, b0 + .3), (b1 - .3, b1)):
        k.box((x0, BAY_Y - .004, z - .23), (x1, BAY_Y, z - .09), 'graphite', GRAPHITE, only=['-y'])


def window(k, u0, u1, y0, y1, z, right):
    """Watch room behind inclined glass. A slim sill, deep mullions."""
    d = 1.5
    k.box((u0, y0, z - d), (u1, y1, z - d + .01), 'graphite', SLATE, only=['+z'])
    k.box((u0, y0 - .1, z - d), (u1, y0, z - .05), 'graphite', GRAPHITE, only=['+y'])
    k.box((u0, y1, z - d), (u1, y1 + .1, z - .05), 'graphite', GRAPHITE, only=['-y'])
    n = 6
    step = (u1 - u0) / n
    for i in range(n + 1):
        x = u0 + i * step
        k.box((x - .03, y0, z - .34), (x + .03, y1, z - .03), 'graphite', GRAPHITE, only=['+x', '-x', '+z'])
    for i in range(n):
        a, b = u0 + i * step + .03, u0 + (i + 1) * step - .03
        k.quad((a, y0, z - .30), (b, y0, z - .30), (b, y1, z - .08), (a, y1, z - .08), 'glass', (.02, .03, .035))
    with k.overhead(y1 - .002, z - d + .35):
        k.channel_light(u0 + .5, -.04, u1 - .5, .04, 0, WARM, 120, depth=.02)
    # desks and backs of displays inside
    for i in range(n):
        a = u0 + i * step
        if i % 3 != 1:
            k.plate(rounded(a + .25, y0 + .12, a + step - .25, y0 + .74, .03), z - .82, .03, 'gloss', INK, .004)
            k.box((a + .1, y0, z - 1.1), (a + step - .1, y0 + .06, z - .7), 'shell', PANEL)
