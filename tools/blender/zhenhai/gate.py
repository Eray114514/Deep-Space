"""Berth D04: the one portal a pilot sees from the seat.

Authored in the berth frame: origin at the centre of the portal on the outer
door plane, +Z outbound, +Y up, metres. The bay is one 420 m pitch of the
middle hangar gallery, 180 m from deck to brow and 90 m deep, with the
landing shelf running out to z = 210. The door is two leaves parting
vertically; this file owns the outer half of each (z -0.6 .. 0).
"""
import numpy as np
from kit import Frame, Soup, unit
from surfaces import (P, WARM, COOL, AMBER, WHITE, RED, GREEN, skin, flood, glazing, trench, chamfer_box,
                      lattice, containers)
from shutter import armour

HALF = 210.     # half the bay pitch
FLOOR = -16.
BROW = 164.
PORTAL = (50., 16.)
COLLAR = 29.
BLUE = (.25, .5, 1.)


def stencil(s, f, a, b, w, h, row, coat=None, c=.06):
    """Legend quad: finish kind 4 + row of LEGENDS in zhenhai-surfaces.js."""
    coat = P['white'] if coat is None else coat
    s.add(f.at([a, a + w, a + w, a], [b, b, b + h, b + h], c), (*coat[:3], 4. + row), uv=[[0, 0], [1, 0], [1, 1], [0, 1]])


def wall(s):
    """Back wall of the gallery around the collar."""
    rng = s.rng
    w = Frame((-HALF, FLOOR, 0), (1, 0, 0), (0, 1, 0))
    full = BROW - FLOOR
    side = HALF - 66
    kw = dict(module=28., gap=1.1, lift=(.45, .8, 1.3), alt=P['hull2'], alt_rate=.12, fittings=.22, rng=rng)
    for a0 in (0., HALF + 66):
        f = w.moved(a0)
        skin(s, f, side, 78, P['hull'], **kw)
        trench(s, f.moved(0, 78), side, 22, 9, rng=rng, pipes=4, glow=.5)
        skin(s, f.moved(0, 100), side, full - 100, P['hull'], groove=40, **kw)
    skin(s, w.moved(HALF - 66, 46), 132, full - 46, P['hull'], **kw)
    # Substrate behind the collar and the door pockets.
    s.rect(w, HALF - 66, 32, HALF + 66, 46, 0, P['graphite'])
    s.rect(w, HALF - 66, 0, HALF - 50, 32, 0, P['graphite'])
    s.rect(w, HALF + 50, 0, HALF + 66, 32, 0, P['graphite'])
    # Pilasters carry the brow either side of the berth. Faces that meet
    # the wall, deck or brow are left open, so those ends are buried.
    for x in (-HALF + 9, -118., 118., HALF - 9):
        chamfer_box(s, (x - 7, FLOOR - 3, -3), (x + 7, BROW + 3, 7), 2.2,
                    {'*': lambda f, ww, hh: skin(s, f, ww, hh, P['hull2'], module=14, gap=.6, lift=(.25, .5), fittings=.1, rng=rng)},
                    skip='-z-y+y')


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
                s.rect(f, g - .45, lo + 1.4, g + .45, hi - 1.4, .74, P['strip'])
            else:
                s.slab(f, lo + .5, d - .55, hi - .5, d + .55, 0, .5, P['hull2'], inset=.16)
                s.slab(f, lo + .9, g - 1., hi - .9, g + 1., 0, .7, P['graphite'], inset=.2)
                s.rect(f, lo + 1.4, g - .45, hi - 1.4, g + .45, .74, P['strip'])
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
        s.rect(front, x-.92, -.48, x+.92, .48, 1.31, (*GREEN, -2.))
        for y in (FLOOR + 4, ph + out - 4):
            x = sx * (pw + out - 4)
            s.slab(Frame((x - 1, y - 1, z1), (1, 0, 0), (0, 1, 0)), 0, 0, 2, 2, 0, .9, P['beacon'], inset=.3)
            s.sprite((x, y, z1 + 1.4), (0, 0, 1), RED, 1.5, 2)
        s.sprite(front.at(-sx*2.35, 0, 1.5), (0, 0, 1), GREEN, 1.2, 0)


def sign(s):
    """Berth board over the lintel."""
    f = Frame((-40, 36, 6.5), (1, 0, 0), (0, 1, 0))
    chamfer_box(s, (-41, 35, -1.5), (41, 59, 6.5), .9, {'+z': lambda g, w, h: s.rect(g, 0, 0, w, h, 0, P['graphite'])},
                edge=P['dark'], skip='-z')
    stencil(s, f, 18.4, 2., 43.2, 18., 2)
    for a in (4., 70.):
        s.slab(f, a, 4, a + 6, 18, 0, .35, P['dark'], inset=.2)
        s.rect(f, a + 1, 5, a + 5, 17, .38, (.12, .95, .34, -1.))
    for side in (-1, 1):
        x = side * 72
        # Tapered press cheeks pick up the haunches on the hall side.
        front = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0))
        def cheek(profile, depth, coat):
            points = [(a * side, b) for a, b in profile]
            s.prism(front, points if side > 0 else points[::-1], 3, depth, coat)
        cheek([(65, -15), (78, -15), (78, 35), (65, 50)], 23, P['graphite'])
        cheek([(65, 1), (76, 12), (76, 34), (65, 46)], 26, P['pale'])
        cheek([(65, -14), (76, -14), (76, 6), (65, -5)], 26, P['orange'])
        cheek([(65, -3), (76, 8), (76, 10), (65, -1)], 24, P['lamp_cool'])
        a = min(side * 67, side * 74)
        s.slab(front, a, 16, a + 7, 33, 26, 26.6, P['dark'], inset=.45)
        ribs = np.arange(17, 32, 1.4)
        s.slab(front, a + .8, ribs, a + 6.2, ribs + .63, 26.6, 27.1, P['rail'], inset=.14)
        s.lamp((x, 17, 45), (0, .1, -1), COOL, 1.3, 82)
    for x in (-30., -10., 10., 30.):
        flood(s, Frame((x, 61.5, 1.5), (1, 0, 0), (0, 1, 0)), reach=70, warm=False, power=.9)
    for sx in (-1, 1):
        s.stick((sx * 30, 35, 3.5), (sx * 30, 30, 3.5), 1.2, P['rail'])


def pylons(s):
    """Alignment masts: two amber bars a pilot can pick out from the roads."""
    rng = s.rng
    for sx in (-1, 1):
        x = sx * 92.
        chamfer_box(s, (x - 6, FLOOR - 2.5, -2.5), (x + 6, 132, 15), 1.8,
                    {'*': lambda f, w, h: skin(s, f, w, h, P['hull2'], module=10, gap=.5, lift=(.2, .4), fittings=.14, rng=rng)},
                    skip='-z-y')
        f = Frame((x - 1.1, FLOOR + 10, 15), (1, 0, 0), (0, 1, 0))
        s.slab(f, -.7, -1, 2.9, 118, 0, .5, P['graphite'], inset=.25)
        ys = np.arange(0., 114., 6.)
        s.rect(f, 0, ys, 2.2, ys + 4.6, .55, (1., .50, .14, -1.))
        s.sprite(f.at(1.1, ys[::3] + 2.3, 1.6), (0, 0, 1), AMBER, 1.4, 0)
        # Flood heads over the apron.
        for y, reach, power in ((132., 300., 1.5), (96., 220., 1.1)):
            head = Frame((x - 5, y, 15), (1, 0, 0), (0, 0, 1))
            s.slab(head, 0, 0, 10, 9, -1.2, 0, P['dark'], bottom=True)
            s.stick((x, y - 1.2, 16), (x, y - 1.2, 23), .8, P['rail'])
            for dx in (-3., 0., 3.):
                s.slab(Frame((x + dx - 1.1, y - 1.2, 18), (1, 0, 0), (0, 0, 1)), 0, 0, 2.2, 4.5, -.6, 0, P['lamp_cool'], bottom=True)
            s.lamp((x, y - 2.5, 20), unit((-sx * .25, -1., .55)), COOL, power, reach)
            s.sprite((x, y - 2.2, 20), unit((-sx * .2, -1., .6)), WHITE, 2.2, 0)
        s.sprite((x, 134.5, 8), (0, 1, 0), RED, 2., 2)


def cab(s):
    """Berth control overlooking the approach, starboard of the collar."""
    rng = s.rng
    x0, x1, y0, y1, z1 = 122., 194., 30., 55., 18.
    chamfer_box(s, (x0, y0, -2.), (x1, y1, z1), 1.4,
                {'*': lambda f, w, h: skin(s, f, w, h, P['pale'], module=9, gap=.45, lift=(.15, .3), fittings=.1, rng=rng),
                 '+z': lambda f, w, h: (skin(s, f, w, 7., P['pale'], module=8, gap=.4, lift=(.15, .3), fittings=0, rng=rng),
                                        glazing(s, f.moved(0, 7.), w, h - 10., warm=True, mullion=3.),
                                        s.rect(f, 0, h - 3., w, h, 0, P['dark']))},
                skip='-z')
    # Brackets, roof plant and whip aerials.
    for x in np.linspace(x0 + 8, x1 - 8, 4):
        s.stick((x, y0, z1 - 3), (x, y0 - 14, 1.5), 1.1, P['rail'])
        s.stick((x, y0 - 14, 1.5), (x, y0, 1.5), .8, P['rail'])
    s.slab(Frame((x0 + 6, y1, 16), (1, 0, 0), (0, 0, -1)), [0, 22, 40], 0, [16, 34, 58], [9, 7, 10], 0, [4.2, 2.6, 3.4],
           P['hull2'], inset=.4)
    for x in (x0 + 4, x1 - 5, x1 - 12):
        s.stick((x, y1, 12), (x, y1 + 17 + (x % 5), 12), .32, P['steel'])
    s.sprite((x1 - 5, y1 + 21, 12), (0, 1, 0), RED, 1.4, 2)
    s.lamp(((x0 + x1) * .5, y0 + 12, z1 + 2), (0, -.5, 1), WARM, .5, 90)
    # Catwalk from the cab to the collar.
    f = Frame((64, 29.6, 1), (1, 0, 0), (0, 0, 1))
    s.slab(f, 0, 0, x0 - 64, 4.2, 0, .4, P['dark'], bottom=True)
    xs = np.arange(64., x0 + .1, 4.2)
    s.stick(np.stack([xs, np.full_like(xs, 30.), np.full_like(xs, 5.)], 1),
            np.stack([xs, np.full_like(xs, 31.3), np.full_like(xs, 5.)], 1), .14, P['yellow'])
    s.stick((64, 31.3, 5), (x0, 31.3, 5), .14, P['yellow'])
    s.stick((64, 30.7, 5), (x0, 30.7, 5), .1, P['yellow'])


def plant(s):
    """Port side: propellant standpipes, receivers and a service gantry."""
    rng = s.rng
    for i, (x, r, col) in enumerate(((-136., 1.5, P['oxide']), (-140.5, 1.1, P['pale']), (-144.2, 1.1, P['steel']),
                                     (-148.4, 1.8, P['orange']), (-153.5, .8, P['steel']))):
        s.tube((x, FLOOR, 2 + r), (x, 150 - 6 * i, 2 + r), r, col, seg=10, caps=False)
        ys = np.arange(FLOOR + 9., 144 - 6 * i, 17.)
        p = np.stack([np.full_like(ys, x), ys, np.full_like(ys, 2 + r)], 1)
        s.tube(p, p + (0, .5, 0), r * 1.35, P['rail'], seg=10)
        s.tube((x, 150 - 6 * i, 2 + r), (x, 150 - 6 * i, .2), r, col, seg=10, caps=False)
    ys = np.arange(FLOOR + 14., 150., 22.)
    s.slab(Frame((-157, 0, 0), (1, 0, 0), (0, 1, 0)), 0, ys, 24.5, ys + 1.2, 0, 5.4, P['rail'], inset=.2)
    # Receivers on saddles.
    for x in (-176., -191.):
        s.capsule((x, FLOOR + 8, 9.5), (x, FLOOR + 46, 9.5), 6.2, P['pale'] if x < -180 else P['oxide'], seg=16, rings=4)
        for y in (FLOOR + 14, FLOOR + 40):
            s.slab(Frame((x - 7, y, 0), (1, 0, 0), (0, 1, 0)), 0, 0, 14, 2, 0, 4.4, P['rail'])
        s.tube((x, FLOOR + 52, 9.5), (x, FLOOR + 61, 9.5), .9, P['steel'], seg=8)
        s.tube((x, FLOOR + 61, 9.5), (x, FLOOR + 61, .2), .9, P['steel'], seg=8, caps=False)
    # Gantry with a rail, lit from below the trench.
    f = Frame((-HALF + 4, 60, 1), (1, 0, 0), (0, 0, 1))
    s.slab(f, 0, 0, 138, 5, 0, .45, P['dark'], bottom=True)
    xs = np.arange(-HALF + 4, -66., 6.)
    s.stick(np.stack([xs, np.full_like(xs, 60.4), np.full_like(xs, 5.8)], 1),
            np.stack([xs, np.full_like(xs, 61.8), np.full_like(xs, 5.8)], 1), .14, P['yellow'])
    s.stick((-HALF + 4, 61.8, 5.8), (-68, 61.8, 5.8), .14, P['yellow'])
    s.stick(np.stack([xs[::3], np.full_like(xs[::3], 60.), np.full_like(xs[::3], 5.)], 1),
            np.stack([xs[::3], np.full_like(xs[::3], 54.), np.full_like(xs[::3], 1.2)], 1), .5, P['rail'])
    # Berth data plate at eye height beside the collar.
    g = Frame((-85.5, -9, 2.3), (1, 0, 0), (0, 1, 0))
    s.slab(g, -.6, -.8, 21., 9.4, -.6, 0, P['graphite'], inset=.15)
    stencil(s, g, 0, 4.9, 20.4, 3.4, 8)
    stencil(s, g, 0, .2, 13.6, 3.4, 7, P['yellow'])


def apron(s):
    """Deck markings and lights between the door and the shelf edge."""
    rng = s.rng
    pw = PORTAL[0]
    edge = 206.
    deck = Frame((-HALF, FLOOR, 0), (0, 0, 1), (1, 0, 0))
    for b0, b1 in ((0., HALF - pw - 4), (HALF + pw + 4, 2 * HALF)):
        skin(s, deck.moved(1, b0), edge - 1, b1 - b0, P['hull2'], module=21, gap=.5, lift=(.12, .2), fittings=.03, rng=rng,
             alt=P['dark'], alt_rate=.15)
    skin(s, deck.moved(COLLAR, HALF - pw - 4), edge - COLLAR, 2 * pw + 8, P['dark'], module=13, gap=.35, lift=(.1, .16),
         fittings=0, rng=rng, alt=P['hull2'], alt_rate=.1)
    lane = Frame((0, FLOOR, 0), (0, 0, 1), (1, 0, 0))
    top = .3
    # Lane edges, centreline and distance bars.
    for sx in (-1, 1):
        s.rect(lane, COLLAR + 3, sx * pw - .45, edge - 8, sx * pw + .45, top, P['yellow'])
        zs = np.arange(COLLAR + 12., edge - 10, 16.)
        x = sx * (pw + 1.6)
        s.slab(lane, zs-1.6, x-.96, zs+1.6, x+.96, 0, .63, P['graphite'], inset=.28)
        s.rect(lane, zs-.95, x-.38, zs+.95, x+.38, .68, (*BLUE, -2.))
        s.sprite(np.stack([np.full_like(zs, sx * (pw + 1.6)), np.full_like(zs, FLOOR + .9), zs], 1), (0, 1, 0), BLUE, .7, 3)
    zs = np.arange(COLLAR + 8., edge - 20, 18.)
    # Break the centreline at both painted legends.
    bars = zs[(zs > 56) & (zs < 170)]
    s.rect(lane, bars, -.6, bars + 10, .6, top, P['white'])
    zs = bars
    s.slab(lane, zs+12.6, -.9, zs+15.4, .9, 0, .48, P['graphite'], inset=.22)
    s.rect(lane, zs+13.2, -.36, zs+14.8, .36, .53, (*GREEN, -2.))
    s.sprite(np.stack([np.zeros_like(zs), np.full_like(zs, FLOOR + .7), zs + 14], 1), (0, 1, 0), GREEN, .6, 3)
    for k, z in enumerate((70., 120., 170.)):
        for sx in (-1, 1):
            n = np.arange(k + 1)
            s.rect(lane, z, sx * (pw - 4 - 2.4 * n) - .7, z + 9, sx * (pw - 4 - 2.4 * n) + .7, top, P['white'])
    s.rect(lane, edge - 8, -pw, edge - 4, pw, top, P['hazard'])
    # Read from the approach: text runs to starboard, its top toward the door.
    text = Frame((-32, FLOOR + top + .02, 56), (1, 0, 0), (0, 0, -1))
    stencil(s, text, 0, 0, 64., 8., 9, P['yellow'], c=0)
    stencil(s, Frame((-21.6, FLOOR + top + .02, 198), (1, 0, 0), (0, 0, -1)), 0, 0, 43.2, 18., 2, P['white'], c=0)
    # Lead-in strobes on stub masts at the shelf edge.
    for sx in (-1, 1):
        for x in (pw + 6, pw + 30):
            p = np.array((sx * x, FLOOR, edge))
            s.stick(p, p + (0, 7, 0), .5, P['rail'])
            s.slab(Frame(p + (-.8, 7, -.8), (0, 0, 1), (1, 0, 0)), 0, 0, 1.6, 1.6, 0, 1., P['beacon'], inset=.3)
            s.sprite(p + (0, 8.6, 0), (0, 0, 1), WHITE, 1.6, 1)


def crane_detail(s, x, z, side):
    """Wheel carriages, mast access, cab and cable gear, clear of the lane."""
    deck = Frame((x, FLOOR, z), (0, 0, 1), (1, 0, 0))
    front = Frame((x, FLOOR, z), (1, 0, 0), (0, 1, 0))
    flank = Frame((x-side*6, FLOOR, z), (0, 0, side), (0, 1, 0))
    # Outboard rollers and brakes cover both running rails.
    for dz in (-9.8, 9.8):
        for dx in (-4, 4):
            s.slab(deck, dz-2.8, dx-1.22, dz+2.8, dx+1.22, 1.26, 3.58, P['graphite'], inset=.33)
            for off in (-1.25, 1.25):
                p = deck.at(dz+off, dx, 1.93)
                s.tube(p+(-1.23,0,0), p+(1.23,0,0), 1., P['rail'], seg=16)
                s.tube(p+(-1.39,0,0), p+(1.39,0,0), .55, P['oxide'], seg=12)
        s.slab(deck, dz-1.4, -6.25, dz+1.4, 6.25, 2.6, 4.12, P['dark'], inset=.16)
    s.slab(front, -5, 2.4, 5, 3.75, 12, 12.35, P['hazard'], inset=.18)
    for dx in (-4.2, 4.2):
        s.rect(front, dx-.45, 3.98, dx+.45, 4.45, 12.12, P['strip'])
    s.slab(flank, -7, 1.7, 7, 3.9, -.8, .41, P['graphite'], inset=.27)
    slots = np.arange(-6.3, 6.4, .58)
    s.slab(flank, slots, 2.16, slots+.25, 3.45, .41, .6, P['rail'])
    # Running boards, guardrails and a ladder from the motor deck to the cab.
    for h, length, width in ((6., 11, 5.7), (27.7, 5.2, 5.4)):
        s.slab(deck, -length, -width, length, width, h-.36, h+.16, P['rail'], bottom=True)
        poles = np.linspace(-length, length, round(length*.86)+1)
        for dx in (-width, width):
            s.stick(deck.at(poles, dx, h), deck.at(poles, dx, h+1.46), .13, P['yellow'])
            for dy in (.82, 1.46):
                s.stick(deck.at(-length, dx, h+dy), deck.at(length, dx, h+dy), .1, P['yellow'])
        s.stick(deck.at(length, -width, h+1.46), deck.at(length, width, h+1.46), .12, P['yellow'])
    for dx in (-.72, .72):
        s.stick(front.at(dx, 6, 3.72), front.at(dx, 28, 3.72), .18, P['steel'])
    steps = np.arange(6.6, 27.8, .52)
    s.stick(front.at(-.72, steps, 3.72), front.at(.72, steps, 3.72), .12, P['yellow'])
    for h in (9, 15, 21, 26):
        s.slab(front, -3.48, h, 3.48, h+.48, 2.86, 3.5, P['rail'])
    for dx in (-3.48, -2.94):
        p = front.at(dx, 6, 2.45)
        s.tube(p, p+(0,21.8,0), .21, P['steel'], seg=8)
    s.slab(deck, -3.6, -5, 4.9, 5, 32.6, 33.25, P['pale'], inset=.25, bottom=True)
    s.slab(front, -4.1, 28.5, 4.1, 29.33, 4, 4.35, P['orange'])
    s.slab(front, [-2.4, -.1, 2.2], 29, [-2.2, .1, 2.4], 32.5, 4., 4.38, P['rail'])
    s.rect(flank, -2.43, 29.34, 2.43, 31.95, -1.43, P['glass_cool'])
    s.rect(flank, -2.43, 28.8, 2.43, 29.2, -1.42, P['orange'])
    # Counterweight, suspended hoist drum and the working light under the jib.
    a, b = sorted((-side*12, -side*8.6))
    s.slab(deck, -2.4, a, 2.4, b, 30, 34, P['dark'], bottom=True)
    for h in (30.4, 31.6, 32.8):
        s.rect(front, a+.2, h, b-.2, h+.39, 2.45, P['yellow'])
    a, b = sorted((side*32, side*37.4))
    s.slab(deck, -2.7, a, 2.7, b, 31.98, 33.72, P['graphite'], bottom=True)
    s.tube(front.at(side*35, 33, -2.9), front.at(side*35, 33, 2.9), 1.32, P['orange'], seg=16)
    s.tube(front.at(side*35, 33, -3.1), front.at(side*35, 33, 3.1), .78, P['rail'], seg=12)
    s.slab(deck, -1., a+.9, 1., b-.9, 31.7, 32., P['lamp_cool'], bottom=True)
    s.lamp(deck.at(4.5, 27, -side*3.9), (-side*.42, -1, .32), COOL, 2.1, 55)
    s.rect(front, -2, 27, 2, 27.36, 5.26, P['lamp_cool'])


def dockside(s):
    """Crane rails, cargo stacks and anchor points outboard of the landing lane."""
    deck = Frame((0, FLOOR, 0), (0, 0, 1), (1, 0, 0))
    front = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0))
    # A ribbed lip with recessed navigation lights below the flight deck.
    xs = np.arange(-180., 193., 12.)
    s.slab(front, -183, -29, 193, -18, 209, 210.5, P['graphite'])
    s.slab(front, xs-1, -30, xs+1, -17, 210.5, 211.8, P['rail'], inset=.33)
    s.slab(front, xs[:-1]+1.5, -26.5, xs[:-1]+10.5, -19.5, 210.5, 211, P['dark'], inset=.4)
    s.rect(front, xs[:-1:3]+2, -22.5, xs[:-1:3]+10, -21.2, 211.2, P['strip'])
    for side in (-1, 1):
        x = side*80
        # Trolley rail, anchors, and the travelling service tower.
        for offset in (-4, 4):
            s.slab(deck, 35, x+offset-1.1, 186, x+offset+1.1, 0, .54, P['graphite'])
            s.slab(deck, 35, x+offset-.32, 186, x+offset+.32, .54, .93, P['steel'])
        for z in np.arange(40, 190, 8):
            s.rect(deck, z, side*66-1, z+4, side*66+1, .32, P['yellow'])
            for dx in (-9, 9):
                p = np.array((x+dx, FLOOR+.18, z))
                s.tube(p, p+(0,.24,0), .76, P['graphite'], seg=8)
                s.tube(p, p+(0,.28,0), .4, P['steel'], seg=6)
        z = 84 if side > 0 else 136
        s.slab(deck, z-12, x-6, z+12, x+6, 2.25, 4.2, P['dark'], inset=.6, bottom=True)
        s.slab(deck, z-11, x-5, z+11, x+5, 4.2, 6, P['orange'], inset=.35)
        mast = np.array((x, FLOOR+6, z))
        end = mast + (0, 29, 0)
        lattice(s, mast, end, 6, 6, 5, .68, P['orange'], up=(0, 0, 1))
        tip = end + (side*36, 0, 0)
        lattice(s, end-(side*11, 0, 0), tip, 4, 5, 5, .65, P['orange'])
        s.stick(end, end+(0, 8, 0), .8, P['steel'])
        s.stick(end+(0, 8, 0), tip, .25, P['steel'])
        s.stick(end+(0, 8, 0), end-(side*11, 0, 0), .25, P['steel'])
        s.slab(deck, z-3, x-4.5, z+4, x+4.5, 28, 33, P['dark'])
        s.rect(front, x-4, 13, x+4, 15, z+4.2, P['glass_cool'])
        s.sprite(end+(0, 8.5, 0), (0, 1, 0), RED, .85, 2)
        s.lamp(tip+(0, -3, 0), (0, -1, 0), COOL, 2.8, 103)
        s.sprite(tip+(0, -3, 0), (0, -1, 0), WHITE, 1.25, 3)
        for dx in (-1, 1):
            s.stick(tip+(dx, 0, 0), tip+(dx, -17, 0), .15, P['steel'])
        s.stick(tip+(-1.6, -17, 0), tip+(1.6, -17, 0), 1.45, P['hazard'])
        crane_detail(s, x, z, side)
        # A few stacks sit well clear of the turn at the mouth.
        for z0, n in ((33, 2), (100, 1), (151, 2)):
            f = Frame((side*164-6, FLOOR+.21, z0), (0, 0, 1), (1, 0, 0))
            containers(s, f, 3, n, 3, cell=(13., 4.4, 4.8), fill=.76, detailed=True)
        for z0 in (60, 122, 178):
            p = np.array((side*147, FLOOR+.28, z0))
            s.tube(p, p+(0, 14, 0), .26, P['rail'], seg=6)
            s.stick(p+(0,14,0), p+(-side*4,14,0), .42, P['steel'])
            lamp = p+(-side*4,13.4,0)
            s.lamp(lamp, (-side*.42, -1, 0), WARM, 2.5, 70)
            s.sprite(lamp, (0, -1, 0), AMBER, .92, 3)
        # A grated utility trench with flush access hatches every other plate.
        x = side*59
        s.slab(deck, 30, x-2.8, 201, x+2.8, .14, .35, P['gap'])
        steps = np.arange(30.2, 200., .84)
        s.slab(deck, steps, x-2.6, steps+.36, x+2.6, .35, .5, P['rail'])
        hatches = np.arange(36., 192., 19.)
        s.slab(deck, hatches, x-2.7, hatches+4, x+2.7, .45, .6, P['hull2'], inset=.12)
        s.rect(deck, hatches+.42, x-2.25, hatches+1, x+2.25, .65, P['yellow'])
        # Collector drums and paired pressure lines run along the outside
        # of the rails. The free ends turn down into the pump housings.
        x = side*107
        for z in (48., 113., 174.):
            s.slab(deck, z-6.2, x-5.3, z+6.2, x+5.3, 0, .85, P['graphite'], inset=.35)
            for dx in (-3.6, 3.6):
                p = np.array((x+dx, FLOOR+4.4, z))
                s.slab(deck, z-3, x+dx-.44, z+3, x+dx+.44, .85, 4.7, P['orange'], inset=.36)
                s.tube(p+(-.25,0,0), p+(.25,0,0), 3.5, P['yellow'], seg=16)
                s.tube(p+(-.41,0,0), p+(.41,0,0), 1.65, P['steel'], seg=12)
                s.tube(p+(-.56,0,0), p+(.56,0,0), .85, P['graphite'], seg=12)
                for a in np.arange(0., 2*np.pi, np.pi/4):
                    pin = p+(0, 2.6*np.cos(a), 2.6*np.sin(a))
                    s.tube(pin+(-.29,0,0), pin+(.29,0,0), .26, P['dark'], seg=6)
            for dx in np.arange(-3, 3.2, .5):
                p = np.array((x+dx, FLOOR+4.4, z))
                s.tube(p, p+(.48,0,0), 2.86, P['dark'], seg=12)
            for dx in (7., 8.9):
                a = np.array((x+dx, FLOOR+1.6, z))
                s.tube(a, a+(0,0,20), .59, P['steel'], seg=8)
                s.tube(a, a-(0,1.58,0), .59, P['oxide'], seg=8)
                s.tube(a+(0,0,20), a+(0,-1.58,20), .59, P['oxide'], seg=8)
                for off in (2, 9.8, 18):
                    s.tube(a+(0,0,off), a+(0,0,off+.5), .83, P['orange'], seg=10)
                    s.slab(deck, z+off-.2, x+dx-.62, z+off+.7, x+dx+.62, .18, 1.4, P['rail'])


def gallery(s):
    """Pressurised traffic control bridge and the two lift trunks."""
    front = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0))
    s.slab(front, -79, 74, 79, 106, 0, 13, P['graphite'], inset=3)
    s.slab(front, -78, 76, 78, 84, 11, 17, P['pale'], inset=1.3, bottom=True)
    s.slab(front, -80, 97, 80, 104, 11, 19, P['hull2'], inset=1, bottom=True)
    s.rect(front, -73, 84, 73, 97, 13.25, P['glass'])
    for x in np.arange(-72, 73, 6):
        s.slab(front, x-.34, 84, x+.34, 98, 13, 16, P['rail'])
    for x in np.arange(-72, 73, 12):
        s.rect(front, x-2.8, 78, x+2.8, 78.6, 17.1, P['strip'])
    for side in (-1, 1):
        x = side*55
        s.slab(front, x-8, 26, x+8, 78, 0, 8, P['dark'], inset=.76)
        for dx, coat in ((-4, 'steel'), (0, 'oxide'), (4, 'steel')):
            s.tube((x+dx, 27, 9), (x+dx, 78, 9), 1.26, P[coat], seg=10)
        ys = np.arange(32., 76., 6.)
        s.slab(front, x-7, ys, x+7, ys+.86, 8, 11, P['rail'])
        s.stick((x, 65, 4), (x, 77, 16), 1.8, P['hull2'])
        s.lamp((x, 74, 18), (0, -1, -.32), COOL, 1.9, 100)
        s.sprite((x, 75, 18), (0, -1, 0), WHITE, 1, 3)
        x = side*105
        ys = np.arange(-9., 121., 9.)
        for dx in (-2, 2):
            s.tube((x+dx, -16, 5), (x+dx, 130, 5), 1.33, P['steel'], seg=10)
        s.slab(front, x-4.4, ys, x+4.4, ys+1, 0, 7, P['hull2'])
        for y in (16, 62, 96):
            s.slab(front, x-5, y, x+5, y+9, 0, 11, P['orange'], inset=.75)
            s.rect(front, x-3, y+2, x+3, y+7, 11.1, P['graphite'])
            s.rect(front, x-2, y+5, x+2, y+6, 11.2, P['lamp_warm'])
    # Two banks of linear actuators and a service walkway on the lintel.
    for x in (-37, -16, 16, 37):
        s.slab(front, x-6, 18.5, x+6, 25.8, 29, 30, P['graphite'], inset=.36)
        for y in (20.1, 22.1, 24.1):
            s.tube((x-5.3,y,30), (x+5.3,y,30), .55, P['steel'], seg=8)
            s.tube((x-4.8,y,30), (x-.7,y,30), .8, P['orange'], seg=8)
            for dx in (-4.9, -1, 4.6):
                s.tube((x+dx,y,30), (x+dx+.32,y,30), .93, P['rail'], seg=10)
        for dx in (-5.35, 5.35):
            s.slab(front, x+dx-.4, 19.2, x+dx+.4, 25.1, 30, 31.15, P['dark'], inset=.1)
    for x in (-48, -27, 0, 27, 48):
        s.slab(front, x-3.4, 19, x+3.4, 25.3, 29, 29.68, P['graphite'], inset=.4)
        ribs = np.arange(19.65, 24.9, .64)
        s.slab(front, x-2.8, ribs, x+2.8, ribs+.26, 29.68, 30, P['rail'])
    for y in (26.45, 27.24, 28.03):
        s.tube((-49,y,29.9), (49,y,29.9), .31, P['rail'], seg=8)
    xs = np.arange(-48., 48.5, 6.)
    s.slab(front, xs-.25, 25.9, xs+.25, 28.6, 29, 30.5, P['hull2'])
    xs = np.arange(-60., 61., 4.)
    s.slab(front, -61, 29.4, 61, 30.1, 26, 32, P['rail'], bottom=True)
    s.stick(front.at(xs, 30, 32), front.at(xs, 31.5, 32), .14, P['yellow'])
    for y in (30.8, 31.5):
        s.stick((-60,y,32), (60,y,32), .14, P['yellow'])


def overhead(s):
    """Lighting trusses under the brow."""
    for z in (34., 64., 88.):
        lattice(s, (-HALF + 8, BROW - 12, z), (HALF - 8, BROW - 12, z), 6, 6, 14, .7, P['rail'], brace=.4)
        xs = np.arange(-HALF + 36, HALF - 30, 56.)
        for x in xs:
            s.stick((x, BROW - 9, z), (x, BROW, z), .6, P['rail'])
            s.slab(Frame((x - 3, BROW - 15, z - 2), (1, 0, 0), (0, 0, 1)), 0, 0, 6, 4, -1.4, 0, P['dark'], bottom=False)
            s.rect(Frame((x - 2.4, BROW - 15.05, z - 1.6), (1, 0, 0), (0, 0, 1)), 0, 0, 4.8, 3.2, 0, P['lamp_warm'])
            s.lamp((x, BROW - 17.5, z), (0, -1, .06), WARM, 1.15, 250)
            s.sprite((x, BROW - 17, z), (0, -1, 0), AMBER, 2., 0)
    # Fascia number under the brow lip, for traffic in the roads.
    f = Frame((-36, BROW - 34, 142), (1, 0, 0), (0, 1, 0))
    chamfer_box(s, (-38, BROW - 36, 136), (38, BROW - 8, 142), 1., {'+z': lambda g, w, h: s.rect(g, 0, 0, w, h, 0, P['graphite'])},
                edge=P['dark'])
    stencil(s, f, 9.6, 2.5, 52.8, 22., 2)
    for x in (-24., 24.):
        s.stick((x, BROW - 8, 139), (x, BROW, 139), 1., P['rail'])
        flood(s, Frame((x, BROW - 5, 142.2), (1, 0, 0), (0, 1, 0)), reach=90, warm=False, power=1.)


def leaf(name, seed, upper):
    """Outer half of one door leaf, closed. Local to the berth frame."""
    s = Soup(name, seed)
    w, h = 51., 16.6
    y0 = 0. if upper else -h
    f = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0))
    s.box((-w, y0, -.6), (w, y0 + h, 0), P['graphite'], skip='-z')
    paints = dict(P, ice=(.18, .8, 1., -1.), amber=(1., .38, .05, -1.))
    sy = 1 if upper else -1
    for sx in (-1, 1):
        def plate(profile, height, finish):
            points = [(x * sx, y * sy) for x, y in profile]
            s.prism(f, points if sx * sy > 0 else points[::-1], 0, .83 * height, paints[finish])
        armour(plate)
        for x in (1.3, 29.9, 48.8):
            a = f.at(sx*x, sy*2.68, .8)
            s.tube(a, a + (0, 0, .13), .38, P['dark'], seg=12)
            s.tube(a, a + (0, 0, .16), .27, P['beacon'], seg=12)
        for x in (sx*24, sx*35):
            for y in (6.2, 13.6):
                a = f.at(x, sy*y, .36)
                s.tube(a, a + (0, 0, .14), .24, P['rail'], seg=10)
                s.tube(a, a + (0, 0, .19), .14, P['dark'], seg=6)
    if upper:
        stencil(s, f, -8.4, 5., 16.8, 7., 2, c=.52)
    else:
        stencil(s, f, -9., -9., 18., 3., 15, c=.52)
        stencil(s, f, -6.6, -12.1, 13.2, 2.2, 8, P['yellow'], c=.52)
    return s


def build():
    s = Soup('Gate', 131)
    wall(s)
    collar(s)
    sign(s)
    pylons(s)
    cab(s)
    plant(s)
    apron(s)
    overhead(s)
    gallery(s)
    dockside(s)
    out = {'Gate': s, 'DoorUpper': leaf('DoorUpper', 137, True), 'DoorLower': leaf('DoorLower', 139, False)}
    for soup in out.values():
        soup.local = True
    return out
