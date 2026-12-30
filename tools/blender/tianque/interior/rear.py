"""The rear wall of the stores: the freight door to the goods lift, a crew door
and a small office on either side. Same castings and plates as the gate at the
other end, a size smaller and darker, so the gate stays the brightest thing."""
from forge import *

DOOR_U, DOOR_Y, DOOR_CUT = 4.9, 6.3, .8
ARMOUR = (.170, .178, .187)


def arch(grow):
    a, h, c = DOOR_U + grow, DOOR_Y + grow, DOOR_CUT + grow * .586
    return [(a, 0), (a, h - c), (a - c, h), (-a + c, h), (-a, h - c), (-a, 0)]


def build(k):
    with k.into('Stores'):
        with k.frame((0, -22, -STORES_END), (1, 0, 0), (0, 1, 0)):
            surround(k)
            for s in (1, -1):
                with k.at(mirror=None if s > 0 else 'x'):
                    leaf(k, s)
                    side(k, s)
            head(k)


STORES_END = 184 + STORES_W


def surround(k):
    lamp = tuple(c * .5 for c in COOL)
    rows = [(.6, .2), (0, .2), (0, 1.0), (.05, 1.05), (.10, 1.05), (.10, .99), (.17, .99), (.17, 1.05), (.22, 1.05), (.75, 1.42), (1.55, 1.42), (1.62, 1.35), (1.62, 0)]
    cols = [INK, IRON, IRON_PALE, IRON, INK, lamp, INK, IRON, IRON_PALE, IRON, IRON_PALE, IRON]
    for i, ((a, za), (b, zb)) in enumerate(zip(rows, rows[1:])):
        lo = [(x, y, za) for x, y in arch(a)]
        hi = [(x, y, zb) for x, y in arch(b)]
        k.mesh(lo + hi, [(j, 6 + j, 7 + j, j + 1) for j in range(5)], 'lamp' if i == 5 else 'graphite', cols[i])
    for s in (None, 'x'):
        with k.at(mirror=s):
            a = DOOR_U + .75
            for y0, y1 in ((.12, 2.1), (2.16, 4.2)):
                k.plate(rect(a + .10, y0, a + .70, y1), 1.46, .04, 'graphite', IRON_PALE, .012)
            k.plate(cut(a + .18, 1.12, a + .62, 1.62, .04), 1.485, .025, 'alloy', DARK_ALLOY, .005, [rect(a + .22, 1.16, a + .58, 1.58)])
            k.sheet(rect(a + .22, 1.16, a + .58, 1.58), 1.47, 'gloss', INK)
            for j, c in enumerate((GREEN, GREY, GREY)):
                k.sheet(rect(a + .26 + .1 * j, 1.5, a + .33 + .1 * j, 1.525), 1.4715, 'signal' if j == 0 else 'print', tuple(q * .5 for q in c))
    with k.frame((0, DOOR_Y - .002, .62), (1, 0, 0), (0, 0, 1)):
        k.channel_light(-3.4, -.05, 3.4, .05, 0, DAY, 620, depth=.03, gain=.8)


def leaf(k, side_):
    """X from the seam outwards. The seam steps once."""
    d = .16 * side_
    seam = [(d, 0), (d, 2.55), (-d, 2.87), (-d, DOOR_Y)]
    k.plate([(DOOR_U + .3, 0), (DOOR_U + .3, DOOR_Y + .1), *[(x, y if y < DOOR_Y else DOOR_Y + .1) for x, y in seam[::-1]]], .34, .2, 'graphite', IRON, .01)
    k.plate([(1.05, .02), (1.05, DOOR_Y - .02), *[(x + .012, min(max(y, .02), DOOR_Y - .02)) for x, y in seam[::-1]]], .60, .26, 'graphite', IRON_PALE, .035)
    o = [(1.16, .95), (DOOR_U + .2, .95), (DOOR_U + .2, DOOR_Y - .3), (1.16, DOOR_Y - .3)]
    k.plate(rect(1.16, .02, DOOR_U + .2, .84), .56, .22, 'graphite', IRON_PALE, .03)
    mid = 3.62
    for a, b in ((.95, mid - .05), (mid + .05, DOOR_Y - .3)):
        k.plate(rect(1.16, a, DOOR_U + .2, b), .53, .19, 'shell', ARMOUR, .03, edge=('graphite', INK))
        k.plate(cut(1.62, a + .4, DOOR_U - .5, b - .4, .25), .555, .025, 'shell', ARMOUR, .008)
    for y in (1.5, 4.9):
        k.plate(cut(.28, y - .24, .92, y + .24, .08), .64, .04, 'graphite', IRON, .012)
        k.cbox((.42, y - .06, .64), (.80, y + .06, .70), 'alloy', DARK_ALLOY, .012)
    k.sheet(rect(.24, 3.3, .29, 4.0), .6012, 'signal', tuple(c * .5 for c in ICE))


def side(k, s):
    """From the ring to the racks: a crew door, the office window, plates."""
    z = .9
    u0, u1 = DOOR_U + 1.64, 17.3
    d0 = 7.7                                     # the crew door
    hole = cut(d0, .02, d0 + 1.24, 2.38, .16, '0011')
    k.plate([(u0, 0), (9.6, 0), (9.6, 3.2), (u0, 3.2)], z, .3, 'shell', PANEL, .012, [offset(hole, -.14)])
    k.plate(offset(hole, -.14), z + .03, .22, 'graphite', IRON_PALE, .012, [hole])
    k.plate(offset(hole, .012), z - .10, .05, 'shell', PALE, .008)
    k.plate(cut(d0 + .22, 1.42, d0 + 1.02, 1.86, .06), z - .092, .008, 'gloss', INK, .003)
    k.cbox((d0 + 1.0, .98, z - .10), (d0 + 1.05, 1.24, z - .045), 'alloy', ALLOY, .008)
    k.channel_light(d0 + .1, 2.58, d0 + 1.14, 2.63, z + .001, DAY, 60, depth=.02, gain=.7)
    k.plate(rounded(d0 + 1.45, 1.16, d0 + 1.57, 1.42, .015), z + .016, .016, 'gloss', INK, .003)
    k.text('GOODS LIFT' if s > 0 else 'STAFF', .13, 'print', GREY, font='latin', align='l', x=d0 + 1.45, y=1.62, z=z)
    # office behind a long window, over a dark plinth
    x0, x1 = 9.62, u1
    k.plate(rect(x0, 0, x1, .92), z, .3, 'graphite', IRON, .012)
    k.plate(rect(x0, .94, x1, 3.2), z, .1, 'shell', PANEL, .012, [cut(x0 + .3, 1.12, x1 - .2, 2.62, .12)])
    o = cut(x0 + .3, 1.12, x1 - .2, 2.62, .12)
    k.band(o, o, z - .1, z - .85, 'graphite', IRON)
    k.sheet(o, z - .85, 'shell', PANEL)
    with k.frame((0, 2.615, z - .55), (1, 0, 0), (0, 0, 1)):
        k.channel_light(x0 + .8, -.04, x1 - .6, .04, 0, WARM if s > 0 else DAY, 130, depth=.01, gain=.7)
    for x in np.linspace(x0 + 1.0, x1 - 1.4, 4):
        k.plate(rounded(x - .42, 1.5, x + .42, 2.04, .02), z - .80, .04, 'gloss', INK, .004)
    k.cbox((x0 + .5, 1.12, z - .8), (x1 - .4, 1.18, z - .3), 'shell', SLATE, .01)
    k.quad((x0 + .3, 1.12, z - .04), (x1 - .2, 1.12, z - .04), (x1 - .2, 2.62, z - .04), (x0 + .3, 2.62, z - .04), 'glass', (.02, .03, .035))
    # over it: a shelf with the light for the wall, then two courses of plates
    k.prism_x([(3.22, 0), (3.22, z + .34), (3.30, z + .42), (3.58, z + .42), (3.58, z + .34), (3.46, z + .30), (3.46, 0)], u0, u1, 'graphite', IRON)
    k.poly([(u0 + .2, 3.465, z + .26), (u1 - .2, 3.465, z + .26), (u1 - .2, 3.465, z + .14), (u0 + .2, 3.465, z + .14)], 'lamp', tuple(c * .5 for c in DAY))
    k.light('area', ((u0 + u1) / 2, 3.5, z + .2), (0, 1, .1), DAY, 460, size=u1 - u0 - .5, size_y=.12, spread=math.radians(150))
    with k.frame((0, 3.219, z + .2), (1, 0, 0), (0, 0, 1)):
        k.channel_light(u0 + .2, -.035, u1 - .3, .035, 0, DAY, 170, depth=.02, gain=.7)
    k.field([rect(u0, 3.5, 10.4, 6.1), rect(10.4, 3.5, 14.0, 6.1), rect(14.0, 3.5, u1, 6.1)], z - .1, .1, 'shell', PALE, gap=.016, bevel=.012)
    k.field([rect(u0, 6.2, 12.2, 8.6), rect(12.2, 6.2, u1, 8.6)], z - .22, .1, 'shell', PANEL, gap=.016, bevel=.012)
    k.sheet(rect(u0 - .4, 3.3, u1, 11), z - .33, 'graphite', INK)
    k.text('S-02' if s > 0 else 'S-01', .8, 'print', PANEL, font='light', align='l', x=u0 + .4 if s > 0 else 13.6, y=5.0, z=z - .1)


def head(k):
    a = DOOR_U + 1.62
    k.plate([(-a, 7.0), (a, 7.0), (a, 8.6), (-a, 8.6)], 1.1, 1.1, 'graphite', IRON, .03)
    k.plate(cut(-a + .3, DOOR_Y + 1.62 + .1, a - .3, 8.5, .1), 1.15, .05, 'graphite', IRON_PALE, .015)
    k.text('FREIGHT 01', .26, 'print', GREY, font='latin', align='l', x=-a + .6, y=8.12, z=1.15, spacing=1.06)
    k.cbox((-17.3, 8.62, 0), (17.3, 9.1, 1.3), 'graphite', IRON, .03, skip=('-z',))
    k.sheet(rect(-17.3, 9.1, 17.3, 11), .5, 'graphite', GRAPHITE)
