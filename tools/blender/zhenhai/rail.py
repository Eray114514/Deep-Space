"""Launch rail: two deep beams that a finished hull is drawn between, held
in yokes of unequal size, with the capacitor house at the breech."""
import math
import numpy as np
from kit import Frame, Soup, cap, loft, shade, unit
from surfaces import P
from works import COLD, FIRE, Member, bank, box, flood, girder, house, lamps, louvres, machines, mains, plate, prism, storeys, tile

NAD = np.array([0., 0., 1.])
RAIL_Z = 81000.
CEILING = 600.
# Stations along the rail: place, length, half breadth, half height.
YOKES = ((9300., 2700., 2050., 1750.), (18600., 1250., 1750., 1500.), (27400., 2300., 1900., 1450.), (36000., 900., 1500., 1300.), (44000., 3300., 1950., 1600.),
         (55200., 1100., 1350., 1150.), (64200., 2000., 1450., 1150.), (74000., 800., 1050., 900.))


def spread(z):
    return float(np.interp(z, (0, 20000, RAIL_Z), (640., 590., 390.)))


def yoke(s, z, long, x, y, rng):
    """Station house: two flanking blocks and the bridges that join them round
    the payload lane, stepped fore and aft and never the same twice."""
    lane, thick = spread(z), min(x, y) * .42
    for q in (-1, 1):
        m = Member((q * (x - thick * .5), 0, z - long * .5), (q * (x - thick * .5), 0, z + long * .5), (q, 0, 0))
        f = lambda tone, w=.2: {'*': lambda p: bank(s, p, rng, 800., (24, 80), 44., tone, wells=w, vents=.08, lit=.08)}
        prism(s, m, box(0, 0, y * 1.5, thick, thick * .22), 0, long, P['hull'], f('hull'))
        a, b = long * rng.uniform(.06, .3), long * rng.uniform(.62, .94)
        prism(s, m, box(y * rng.uniform(-.15, .15), thick * .62, y * rng.uniform(.6, .95), thick * .42, thick * .1), a, b, P['pale'], f('pale', .3))
        prism(s, m, box(0, 0, y * 1.62, thick * 1.1, thick * .24), long * .5 - 110, long * .5 + 110, P['hull2'])
        # Coil packs line the inner face.
        g = Frame(m.at(0, -thick * .5, 0), m.d, np.cross(-m.n, m.d))
        t = np.arange(60, long - 160, 210.)
        s.slab(g, t, -y * .5, t + 140, y * .5, 0, 110, P['bronze'], inset=18)
        h = Frame(m.at(0, 0, long * .5), m.e, m.n) if np.cross(m.e, m.n) @ m.d > 0 else Frame(m.at(0, 0, long * .5), m.n, m.e)
        # Root of the beam it carries.
        k = Member((q * lane, 0, z - long * .42), (q * lane, 0, z + long * .42), (q, 0, 0))
        prism(s, k, box(0, (x - thick - lane) * .5, y * .72, x - thick - lane, 60), 0, k.L, P['graphite'], f('dark', .4))
    for q in (-1, 1):
        w = x * 2 - thick * .3
        part = long * rng.uniform(.55, .9)
        at = z + (long - part) * rng.uniform(-.5, .5)
        m = Member((-w * .5, q * (y - thick * .4), at), (w * .5, q * (y - thick * .4), at), (0, q, 0))
        prism(s, m, box(0, 0, part, thick * .8, thick * .2), 0, m.L, P['hull2'], {'*': lambda p: bank(s, p, rng, 900., (24, 80), 44., 'hull2', wells=.25, vents=.1)})
        if long > 1500:
            f = Frame(m.at(0, thick * .4, 0), m.d, np.cross(m.n, m.d))
            house(s, f, m.L * .22, -part * .3, m.L * rng.uniform(.5, .74), part * .3, thick * rng.uniform(.5, .9), rng, 'hull', mast=q > 0)
            lamps(s, m.at(0, thick * .46, np.array([m.L * .1, m.L * .9])), 40., COLD, m.n)
            for v in (-1, 1): flood(s, m.at(v * part * .56, thick * .1, m.L * .5), m.at(v * (part * .5 + 1500), -thick * .5, m.L * .5), 1.1, 2400.)


def rail():
    s = Soup('Rail', 13)
    rng = s.rng
    # Beams, in lengths that step down towards the muzzle.
    cuts = [2600., 11200., 20600., 30600., 41200., 52800., 63400., 72600., RAIL_Z]
    for q in (-1, 1):
        for i, (z0, z1) in enumerate(zip(cuts, cuts[1:])):
            k = 1. - .55 * i / 7
            x = q * spread((z0 + z1) * .5)
            m = Member((x, 0, z0 + 60), (x, 0, z1 - 60), (q, 0, 0))
            w, d = 1500. * k, 720. * k
            # Two flanges and a web: the armature runs in the open side.
            for y in (-1, 1):
                prism(s, m, box(y * w * .36, 0, w * .28, d, d * .12), 0, m.L, P['pale' if y > 0 else 'hull'],
                      {j: (lambda p, y=y: bank(s, p, rng, 1300., (14, 40), 30., 'pale' if y > 0 else 'hull', wells=.08)) for j in (2, 4, 6)})
            prism(s, m, box(0, d * .12, w * .46, d * .52, 0), 0, m.L, P['graphite'],
                  {2: lambda p: bank(s, p, rng, 500., (20, 60), 40., 'dark', bed='gap', wells=.4)})
            f = Frame(m.at(0, d * .39, 0), m.d, np.cross(m.n, m.d))
            mains(s, f, 0, -w * .2, m.L, w * .2, 20, rng, 'x', .7)
            t = np.arange(120., m.L - 260, 420.)
            g = Frame(m.at(0, -d * .15, 0), m.d, np.cross(-m.n, m.d))
            s.slab(g, t, -w * .2, t + 250, w * .2, 0, d * .22, P['bronze'], inset=14)
            s.slab(g, t + 40, -w * .12, t + 210, w * .12, d * .22, d * .3, P['steel'], inset=8)
            # Frames tie the flanges at an uneven pitch.
            t = 300.
            while t < m.L - 300:
                prism(s, m, box(0, d * .06, w * 1.05, d * 1.12, d * .16), t, t + 130 * k, P['hull2'])
                t += rng.uniform(900, 1700)
    # Portals above and below the lane keep the two beams parallel.
    z = 12500.
    while z < RAIL_Z - 3000:
        if min(abs(z - y[0]) - y[1] * .5 for y in YOKES) > 500:
            x, k = spread(z), 1. - .5 * z / RAIL_Z
            for y in (-1, 1):
                m = Member((-x - 280 * k, y * 860 * k, z), (x + 280 * k, y * 860 * k, z), (0, y, 0))
                prism(s, m, box(0, 0, 300 * k, 260 * k, 40 * k), 0, m.L, P['hull2'])
                for q in (-1, 1): prism(s, Member((q * x, y * 520 * k, z), (q * x, y * 860 * k, z), NAD), box(0, 0, 420 * k, 260 * k), 0, 340 * k, P['hull2'])
        z += rng.uniform(1900, 3300)
    for station in YOKES: yoke(s, *station, rng)
    # Muzzle blocks.
    for q in (-1, 1):
        m = Member((q * 400, 0, RAIL_Z - 1500), (q * 400, 0, RAIL_Z + 300), (q, 0, 0))
        prism(s, m, box(0, 40, 900, 420, 90), 0, m.L, P['hull2'], {'*': lambda p: bank(s, p, rng, 500., (14, 36), 24., 'hull2', wells=.2)})
        prism(s, m, box(0, 40, 960, 480, 90), 300, 520, P['rust'])
        prism(s, m, box(0, 40, 980, 500, 90), m.L - 260, m.L, P['pale'])
        lamps(s, m.at(0, 40, m.L + 4), 60., FIRE, NAD)
    # Breech: a stepped house under the crown, capacitor banks about it.
    def ring(r, n=12, turn=.5):
        a = (np.arange(n) + turn) * 2 * math.pi / n
        return [(r * math.cos(x), r * math.sin(x)) for x in a]
    m = Member((0, 0, CEILING - 100), (0, 0, 8000), (0, 1, 0))
    steps = ((0, 760, 3350, 'hull2'), (760, 1160, 3050, 'graphite'), (1160, 2300, 3260, 'hull'), (2300, 2620, 2700, 'graphite'), (2620, 3500, 2900, 'pale'),
             (3500, 3900, 2200, 'graphite'), (3900, 5000, 2350, 'hull'), (5000, 6200, 1850, 'hull2'))
    for t0, t1, r, tone in steps:
        def wall(p, tone=tone):
            if tone == 'graphite': louvres(s, p, 0, 0, p.w, p.h, 60, rng, P['hull2'], P['gap'])
            elif tone == 'hull' and rng.random() < .5: storeys(s, p, 60, 40, p.w - 60, p.h - 40, 60, rng, P['hull'], True, 80.)
            else: bank(s, p, rng, 900., (30, 90), 50., tone, wells=.22)
        prism(s, m, ring(r), t0, t1, P[tone], {'*': wall})
        if t1 < 6000:
            f = Frame(m.at(0, 0, t1), m.e, m.n) if np.cross(m.e, m.n) @ m.d > 0 else Frame(m.at(0, 0, t1), m.n, m.e)
            for i in range(12):
                a = i * math.pi / 6
                u = f.u * math.cos(a) + f.v * math.sin(a)
                g = Frame(f.o + u * r * .9, np.cross(u, f.n), u)
                g = g if g.n @ f.n > 0 else Frame(g.o, -g.u, g.v)
                s.slab(g, -r * .13, -r * .09, r * .13, r * .07, 0, rng.uniform(60, 240), P[('hull2', 'dark', 'steel', 'pale')[i % 4]], inset=14)
    for i in range(6):
        a = (i + .5) * math.pi / 3
        er = np.array([math.cos(a), math.sin(a), 0.])
        L = (6900., 5200., 7800., 5600., 7300., 4800.)[i]
        b = Member(er * 2850 + NAD * 2300, er * 2850 + NAD * (2300 + L), er)
        prism(s, b, box(0, 0, 1050, 820, 130), 0, L, P['hull2'], {'*': lambda p: bank(s, p, rng, 900., (24, 70), 44., 'hull2', wells=.2, vents=.16)})
        for t in np.arange(500, L - 300, 1150.): prism(s, b, box(0, 0, 1190, 960, 150), t, t + 240, P['hull' if int(t) % 2 else 'graphite'])
        prism(s, b, box(0, 0, 1190, 960, 150), L - 200, L + 60, P['pale'])
        for t in (1200., L - 900): prism(s, Member(b.at(0, -380, t), b.at(0, -1500, t), NAD), box(0, 0, 300, 420), 0, 1120, P['graphite'])
    return s
