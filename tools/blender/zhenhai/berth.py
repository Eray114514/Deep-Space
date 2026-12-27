"""Berth D04: the one portal a pilot sees from the seat.

Authored in the berth frame: origin at the centre of the portal on the outer
door plane, +Z outbound, +Y up, metres. The collar stands inside the hood of
harbour.py. The door is two leaves parting vertically; this file owns the
outer half of each (z -0.6 .. 0).
"""
import numpy as np
from kit import Frame, Soup
from surfaces import P, COOL, skin, chamfer_box
from shutter import armour
from works import COLD, FIRE, plaque

FLOOR = -16.
PORTAL = (50., 16.)
COLLAR = 29.
EDGE = 206.
GREEN = (.15, 1., .35, -3.2)
BLUE = (.25, .5, 1., -3.2)


def collar(s):
    """Portal frame standing 29 m proud of the door. The leaves run into
    pockets in the lintel and under the deck."""
    pw, ph = PORTAL
    rng = s.rng
    z1 = COLLAR
    out = 14.
    c = 1.6
    back = -2.2      # buried ends, see wall()
    guide = (6., 15., 24.)
    rib = np.array((3., 9.5, 12., 18.5, 21., 27.))

    def face(col, m, strip):
        def draw(f, w, h):
            skin(s, f, w, h, col, module=m, gap=.5, lift=(.18, .34), fittings=.12, rng=rng)
            if strip:
                s.rect(f, *strip(w, h), .42, P['hazard'])
        return draw

    def reveal(depth, lo, hi, along_a):
        """Liner of the opening: ribs and three frames of guidance light.
        depth maps station z to the face coordinate that runs outboard."""
        def draw(f, w, h):
            s.rect(f, 0, 0, w, h, 0, P['dark'])
            d = depth(rib)
            g = np.array([depth(z) for z in guide])
            if along_a:
                s.slab(f, d - .55, lo + .5, d + .55, hi - .5, 0, .5, P['hull2'], inset=.16)
                s.slab(f, g - 1., lo + .9, g + 1., hi - .9, 0, .7, P['graphite'], inset=.2)
                s.rect(f, g - .45, lo + 1.4, g + .45, hi - 1.4, .74, COLD)
            else:
                s.slab(f, lo + .5, d - .55, hi - .5, d + .55, 0, .5, P['hull2'], inset=.16)
                s.slab(f, lo + .9, g - 1., hi - .9, g + 1., 0, .7, P['graphite'], inset=.2)
                s.rect(f, lo + 1.4, g - .45, hi - 1.4, g + .45, .74, COLD)
        return draw

    for sx in (-1, 1):
        x0, x1 = sorted((sx * pw, sx * (pw + out)))
        inner = '-x' if sx > 0 else '+x'
        # The -x face runs from the wall outward, the +x face from the lip inward.
        depth = (lambda z: z - back - c) if sx > 0 else (lambda z: z1 - c - z)
        hazard = (lambda w, h: (0, .5, 1.5, 2 * ph + .5)) if sx > 0 else (lambda w, h: (w - 1.5, .5, w, 2 * ph + .5))
        chamfer_box(s, (x0, FLOOR - c - .5, back), (x1, ph + out, z1), c,
                    {'*': face(P['hull2'], 9., None), '+z': face(P['dark'], 7., hazard),
                     inner: reveal(depth, .5, 2 * ph + .5, True)}, skip='-z-y')
        for z in guide:
            s.lamp((sx * (pw - 1.2), 0, z), (-sx, 0, 0), COOL, .5, 120)
    x0 = -pw - c - .2
    chamfer_box(s, (x0, ph, back), (-x0, ph + out, z1), c,
                {'*': face(P['hull2'], 9., None), '+z': face(P['dark'], 7., lambda w, h: (.2, 0, w - .2, 1.5)),
                 '-y': reveal(lambda z: z - back - c, .2, 2 * pw + .2, False)}, skip='-z-x+x')
    for z in guide:
        for x in (-30., 0., 30.):
            s.lamp((x, ph - 1.2, z), (0, -1, -.55), COOL, 1.25, 110)
    # Threshold plate and its hazard bar.
    deck = Frame((-pw, FLOOR, z1), (1, 0, 0), (0, 0, -1))
    s.slab(deck, 0, 0, 2 * pw, z1, 0, .22, P['dark'], inset=.2)
    s.rect(deck, 0, 0, 2 * pw, 3., .26, P['hazard'])
    # Removable covers above the lower pocket, with latches on both edges.
    xs = np.arange(.3, 99., 5.)
    s.slab(deck, xs, 22, xs+4.4, 27.8, .22, .31, P['graphite'], inset=.09)
    s.slab(deck, xs+.17, 22.2, xs+4.23, 27.6, .31, .37, P['hull2'], inset=.09)
    for z in (22.5, 27):
        s.rect(deck, xs+.56, z, xs+1.04, z+.28, .4, P['gap'])
        s.rect(deck, xs+3.36, z, xs+3.84, z+.28, .4, P['gap'])
    for x in (4., 95.):
        s.slab(deck, x, 3.2, x+1, 22, .22, .32, P['graphite'])
        zs = np.arange(3.3, 21.7, .45)
        s.slab(deck, x+.08, zs, x+.92, zs+.18, .32, .39, P['rail'])
    # Corner beacons on the face and a pair of clearance lights.
    for sx in (-1, 1):
        # Service covers on the jamb, recessed warning lens, paired
        # conduits to the locking dogs and the keeper bolts on each shoe.
        front = Frame((sx*57, 0, z1), (1, 0, 0), (0, 1, 0))
        ys = np.array([-15., -7.5, 1.8, 9.3, 16.8])
        s.slab(front, -2.35, ys, 2.35, ys+6.6, .12, .68, P['graphite'], inset=.26)
        s.slab(front, -1.86, ys+.45, 1.86, ys+6.15, .68, .87, P['dark'], inset=.23)
        s.rect(front, -.96, ys+4.7, .96, ys+5.25, .92, P['yellow'])
        for dx in (-1.5, 1.5):
            for h in (.93, 5.76):
                pins = front.at(dx, ys+h, .86)
                s.tube(pins, pins+(0,0,.15), .17, P['steel'], seg=6)
        for dx in (.48, 1.14):
            p = front.at(sx*(2.5+dx), -9., .77)
            s.tube(p, p+(0,31,0), .25, P['rail'], seg=8)
        x = sx*3.35
        s.slab(front, x-.84, ys[1:]+.5, x+.84, ys[1:]+.96, .3, 1.16, P['hull2'], inset=.12)
        x = -sx*2.35
        s.slab(front, x-1.6, -1.3, x+1.6, 1.3, .2, 1.25, P['graphite'], inset=.4)
        s.rect(front, x-.92, -.48, x+.92, .48, 1.31, GREEN)
        for y in (FLOOR + 4, ph + out - 4):
            x = sx * (pw + out - 4)
            s.slab(Frame((x - 1, y - 1, z1), (1, 0, 0), (0, 1, 0)), 0, 0, 2, 2, 0, .9, FIRE, inset=.3)


def apron(s):
    """Plates, marks and lights of the landing shelf, door to edge."""
    rng = s.rng
    pw = PORTAL[0]
    lane = Frame((0, FLOOR, 0), (0, 0, 1), (1, 0, 0))
    skin(s, lane.moved(COLLAR, -pw - 4), EDGE - COLLAR, 2 * pw + 8, P['dark'], module=13, gap=.35, lift=(.1, .16), fittings=0, rng=rng,
         alt=P['hull2'], alt_rate=.1)
    for a, b in ((-210., -pw - 4.6), (pw + 4.6, 210.)):
        skin(s, lane.moved(1, a), EDGE - 1, b - a, P['hull2'], module=21, gap=.5, lift=(.12, .2), fittings=.03, rng=rng, alt=P['dark'], alt_rate=.15)
    top = .3
    for sx in (-1, 1):
        s.rect(lane, COLLAR + 3, sx * pw - .45, EDGE - 8, sx * pw + .45, top, P['yellow'])
        z = np.arange(COLLAR + 12., EDGE - 10, 16.)
        x = sx * (pw + 1.6)
        s.slab(lane, z - 1., x - .5, z + 1., x + .5, 0, .34, P['graphite'], inset=.16)
        s.rect(lane, z - .72, x - .22, z + .72, x + .22, .37, BLUE)
        # Low lights throw across the lane from its edge.
        y, x = z[1::2], sx * (pw + 6.4)
        s.slab(lane, y - 2.1, x - .7, y + 2.1, x + .7, 0, .95, P['graphite'], inset=.3)
        lens = Frame((x - sx * .56, FLOOR, 0), (0, 0, -sx), (0, 1, 0))
        s.slab(lens, -sx * y - 1.5, .38, -sx * y + 1.5, .7, -.1, .14, COLD, inset=.03)
        s.lamp(np.array([(x - sx, FLOOR + 2.6, v) for v in y]), (-sx * .8, -.6, 0), 1, .9, 44)
    # Centreline bars with their lights, broken at the board.
    z = np.arange(COLLAR + 26., 172., 18.)
    s.rect(lane, z, -.6, z + 10, .6, top, P['white'])
    s.slab(lane, z + 12.6, -.9, z + 15.4, .9, 0, .48, P['graphite'], inset=.22)
    s.rect(lane, z + 13.2, -.36, z + 14.8, .36, .53, GREEN)
    for k, z in enumerate((70., 120., 170.)):
        for sx in (-1, 1):
            n = np.arange(k + 1)
            s.rect(lane, z, sx * (pw - 4 - 2.4 * n) - .7, z + 9, sx * (pw - 4 - 2.4 * n) + .7, top, P['white'])
    s.rect(lane, EDGE - 8, -pw, EDGE - 4, pw, top, P['hazard'])
    # Read from the approach: text runs to starboard, its top toward the door.
    text = Frame((0, FLOOR + top + .02, 0), (1, 0, 0), (0, 0, -1))
    plaque(s, text, 0, -187, 13., 2, rim=.04)
    plaque(s, text, 0, -44, 5.4, 5, coat=P['yellow'], rim=.06)
    for sx in (-1, 1):
        for x in (pw + 6, pw + 30):
            p = np.array((sx * x, FLOOR, EDGE))
            s.slab(Frame(p, (0, 0, 1), (1, 0, 0)), -.9, -.9, .9, .9, 0, .9, P['graphite'], inset=.3)
            s.slab(Frame(p + (0, .9, 0), (0, 0, 1), (1, 0, 0)), -.42, -.42, .42, .42, 0, .6, FIRE, inset=.14)


def leaf(name, seed, upper):
    """Outer half of one door leaf, closed. Local to the berth frame."""
    s = Soup(name, seed)
    w, h = 51., 16.6
    y0 = 0. if upper else -h
    f = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0))
    s.box((-w, y0, -.6), (w, y0 + h, 0), P['graphite'], skip='-z')
    paints = dict(P, ice=(.18, .8, 1., -3.2), amber=(1., .38, .05, -3.2))
    sy = 1 if upper else -1
    for sx in (-1, 1):
        def plate(profile, height, finish):
            points = [(x * sx, y * sy) for x, y in profile]
            s.prism(f, points if sx * sy > 0 else points[::-1], 0, .83 * height, paints[finish])
        armour(plate)
        for x in (1.3, 29.9, 48.8):
            a = f.at(sx*x, sy*2.68, .8)
            s.tube(a, a + (0, 0, .13), .38, P['dark'], seg=12)
            s.tube(a, a + (0, 0, .16), .27, FIRE, seg=12)
        for x in (sx*24, sx*35):
            for y in (6.2, 13.6):
                a = f.at(x, sy*y, .36)
                s.tube(a, a + (0, 0, .14), .24, P['rail'], seg=10)
                s.tube(a, a + (0, 0, .19), .14, P['dark'], seg=6)
    if upper:
        plaque(s, f.moved(0, 0, .5), 0, 8.5, 6.4, 2, rim=.07)
    else:
        plaque(s, f.moved(0, 0, .5), 0, -7.6, 2.8, 6, rim=.12)
        plaque(s, f.moved(0, 0, .5), 0, -11.6, 2.1, 4, coat=P['yellow'], rim=.12)
    return s


def gate():
    s = Soup('Gate', 131)
    collar(s)
    apron(s)
    return s


def door(upper):
    return leaf('DoorUpper', 137, True) if upper else leaf('DoorLower', 139, False)
