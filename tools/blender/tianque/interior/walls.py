"""The bulkhead either side of the gate."""
from forge import *


def build(k):
    with k.gate():
        for side in (None, 'x'):
            with k.at(mirror=side):
                wall(k, side is None)


POSTS = (10.02, 13.42, 16.90)    # middle of the posts that stand on the ledge
SHELF = 5.74, 5.98               # the ledge over the windows
JOINT, EASE = .034, .024
WASH = (.93, .97, 1.0)


def wall(k, right):
    z = WALL
    u0, u1 = RING_U + .02, WALL_U
    b0, b1 = BAY_U0, BAY_U1
    # jambs of the recess and the lintel over it
    k.field([rect(u0, .02, b0, BAY_Y), rect(b1, .02, u1, BAY_Y)], z, .05, 'shell', PANEL, gap=.012, bevel=.010)
    k.field([rect(u0, BAY_Y, 9.32, 3.80), rect(9.32, BAY_Y, 11.86, 3.80), rect(11.86, BAY_Y, 14.40, 3.80), rect(14.40, BAY_Y, u1, 3.80)], z, .05, 'shell', [PANEL, PALE, PALE, PANEL], gap=JOINT, bevel=EASE)
    k.sheet(rect(u0 - .3, .0, b0 - .01, BAY_Y), z - .051, 'graphite', INK)
    k.sheet(rect(b1 + .01, .0, u1, BAY_Y), z - .051, 'graphite', INK)
    lo, hi = 4.02, 5.66
    k.sheet(rect(u0 - .3, BAY_Y + .01, u1, lo - .01), z - .051, 'graphite', INK)
    # a dark sill runs under the glazing
    k.prism_x([(3.83, z - .2), (3.83, z + .05), (3.87, z + .09), (3.97, z + .09), (lo, z + .02), (lo, z - .2)], u0 - .02, u1, 'graphite', IRON_PALE)
    k.sheet(rect(u0 - .3, hi + .01, u1, 10.95), z - .42, 'graphite', INK)
    window(k, u0 + .10, u1, lo, hi, z, right)
    upper(k, u0, u1, z)
    # light shelf over the recess: washes the desk front and the floor
    with k.overhead(BAY_Y - .004, z - .16):
        k.channel_light(b0 + .3, -.05, b1 - .3, .05, 0, DAY, 420, depth=.03)
    for w0, w1 in ((BAY_BACK, z - .23), (z - .09, z)):
        k.box((b0, BAY_Y - .004, w0), (b1, BAY_Y, w1), 'graphite', GRAPHITE, only=['-y'])
    for x0, x1 in ((b0, b0 + .3), (b1 - .3, b1)):
        k.box((x0, BAY_Y - .004, z - .23), (x1, BAY_Y, z - .09), 'graphite', GRAPHITE, only=['-y'])


def upper(k, u0, u1, z):
    """Over the windows the wall is built like the flight deck: posts, framed
    panels between them, and a ledge that hides the light on both."""
    y0, y1 = SHELF
    lip = z + .52
    k.prism_x([(y0 - .08, z - .42), (y0 - .08, z + .10), (y0, lip - .06), (y0 + .03, lip), (y1 - .02, lip), (y1, lip - .02), (y1, lip - .14), (y1 - .12, lip - .16), (y1 - .12, z - .42)],
              u0 - .02, u1, 'graphite', IRON)
    cuts = [u0, POSTS[0], POSTS[1], POSTS[2] + .17]
    with k.at(z=lip):
        for a, b in zip(cuts, cuts[1:]):
            m = (a + b) / 2
            k.field([rect(a, y0 + .045, m, y1 - .035), rect(m, y0 + .045, b, y1 - .035)], .035, .035, 'shell', PANEL, gap=JOINT, bevel=.016)
    # the glazing gets a little of it from the underside
    with k.frame((0, y0 - .04, z + .30), (1, 0, 0), (0, .20, 1)):
        k.channel_light(u0 + .3, -.025, u1 - .4, .025, .012, DAY, 70, depth=.012, gain=.7)
    for x in POSTS:
        post(k, x, z)
    for i, (a, b) in enumerate(zip((u0 - .17, *POSTS), POSTS)):
        panel(k, a + .17, b - .17, z, i)


def post(k, x, z):
    y1 = SHELF[1]
    k.cbox((x - .17, y1 - .12, z - .42), (x + .17, 10.98, z + .16), 'graphite', IRON, .03, skip=('-z', '+y', '-y'))
    k.cbox((x - .08, y1 + .62, z + .10), (x + .08, 10.98, z + .24), 'graphite', IRON_PALE, .02, skip=('-z', '+y'))
    k.cbox((x - .25, y1 - .10, z - .1), (x + .25, y1 + .60, z + .30), 'graphite', IRON_PALE, .05, skip=('-z', '-y'))
    for dx in (-.16, .16):
        for y in (y1 + .10, y1 + .48):
            k.screw(x + dx, y, z + .30, .022)
    k.box((x - .25, y1 + .27, z + .29), (x + .25, y1 + .295, z + .3005), 'graphite', INK, only=['+z'])


def panel(k, a, b, z, i):
    """One field between two posts: a dark frame with cut corners, the pale
    panel set back in it, an air slot above, a hatch in the lower corner."""
    y0, y1 = SHELF[1] - .10, 8.62
    outer = rect(a, y0, b, y1)
    hole = cut(a + .16, y0 + .26, b - .16, y1 - .16, .34)
    k.plate(outer, z, .30, 'graphite', IRON_PALE, .02, [hole], edge=('graphite', IRON))
    inner = offset(hole, .05)
    back = z - .15
    k.sheet(offset(hole, -.02), back - .06, 'graphite', INK)
    x0, x1 = hole[0][0], hole[1][0]
    lo, hi = min(p[1] for p in inner), max(p[1] for p in inner)
    # the panel is laid in two sheets that meet off the middle
    c = a + (b - a) * (.62 if i % 2 else .38)
    left = [p for p in inner if p[0] < c]
    right = [p for p in inner if p[0] > c]
    g = JOINT / 2
    left = sorted_loop(left + [(c - g, lo), (c - g, hi)])
    right = sorted_loop(right + [(c + g, lo), (c + g, hi)])
    k.plate(left, back, .05, 'shell', PANEL, EASE, edge=('graphite', INK))
    k.plate(right, back, .05, 'shell', PANEL, EASE, edge=('graphite', INK))
    # hatch
    s = 1 if i % 2 else -1
    e = (b - .16 - .50) if s > 0 else (a + .16 + .50)
    k.plate(cut(e - .24, y0 + .50, e + .24, y0 + .86, .07), back + .03, .03, 'shell', PANEL, .012)
    k.pocket(rect(e - .10, y0 + .64, e + .10, y0 + .72), back + .031, .02, 'graphite', INK)
    # lifting eyes of the sheets
    for x, y in ((a + .60, y1 - .46), (b - .60, y1 - .46)):
        k.lathe((x, y, back), (0, 0, 1), [(.055, 0), (.055, .012), (.045, .018), (.030, .018), (.026, .006), (0, .006)], 'alloy', DARK_ALLOY, n=20)
    # wash from the trough in the ledge
    with k.frame(((a + b) / 2, SHELF[1] - .10, z + .27), (1, 0, 0), (0, 0, -1)):
        h = (b - a) / 2 - .16
        k.sheet(rect(-h, -.06, h, .06), 0, 'lamp', tuple(q * .5 for q in WASH))
        k.light('area', (0, 0, .02), (0, .28, 1), WASH, 24 * (b - a), size=2 * h, size_y=.10, spread=math.radians(140))
    # air slot, and plain plates up to the ceiling
    k.plate(rect(a, y1 + .05, b, 9.42), z - .08, .22, 'graphite', IRON, .02, [rect(a + .14, y1 + .19, b - .14, 9.28)])
    k.louvre(a + .14, y1 + .19, b - .14, 9.28, z - .12, pitch=.10, depth=.09, col=IRON_PALE, blade=.014)
    k.field([rect(a, 9.47, c, 10.95), rect(c, 9.47, b, 10.95)], z - .10, .06, 'shell', SLATE, gap=JOINT, bevel=EASE)


def sorted_loop(points):
    """Corners of a convex outline, counter clockwise."""
    cx, cy = (sum(p[i] for p in points) / len(points) for i in (0, 1))
    return sorted(points, key=lambda p: math.atan2(p[1] - cy, p[0] - cx))


def window(k, u0, u1, y0, y1, z, right):
    """Watch room behind inclined glass. A slim sill, deep mullions."""
    d = 1.5
    k.box((u0, y0, z - d), (u1, y1, z - d + .01), 'shell', PANEL, only=['+z'])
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
        k.channel_light(u0 + .5, -.05, u1 - .5, .05, 0, WARM, 760, depth=.02)
    # inside: cabinets along the back, a row of desks with their displays
    for i in range(n):
        a, b = u0 + i * step, u0 + (i + 1) * step
        if i % 3 != 2:
            k.field([rect(a + .06, y0, (a + b) / 2, y0 + 1.12), rect((a + b) / 2, y0, b - .06, y0 + 1.12)], z - d + .30, .28, 'graphite', IRON_PALE, gap=.02, bevel=.008)
            for x in ((a + b) / 2 - .10, (a + b) / 2 + .10):
                k.box((x - .012, y0 + .46, z - d + .30), (x + .012, y0 + .70, z - d + .32), 'alloy', ALLOY)
        else:
            k.plate(rect(a + .20, y0 + .52, b - .20, y0 + 1.22), z - d + .06, .04, 'gloss', INK, .006)
            for j in range(3):
                k.sheet(rect(a + .28, y0 + .64 + j * .17, a + .28 + (.30, .74, .52)[j], y0 + .70 + j * .17), z - d + .0615, 'signal', tuple(q * .5 for q in ICE))
        if i % 3 != 1:
            for x in (a + step * .32, a + step * .70):
                k.plate(rounded(x - .27, y0 + .24, x + .27, y0 + .60, .03), z - .70, .03, 'gloss', INK, .004)
                k.box((x - .03, y0 + .05, z - .76), (x + .03, y0 + .34, z - .73), 'graphite', IRON)
            k.box((a + .1, y0, z - 1.0), (b - .1, y0 + .06, z - .5), 'shell', PANEL)
