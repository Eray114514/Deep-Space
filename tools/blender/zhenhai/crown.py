"""Crown: two thick plates with a deep machinery storey between them, a city
stepping up to the command tower, and a coffered ceiling over the claw."""
import math
import numpy as np
from kit import Frame, Patch, Soup, cap, loft, shade, unit
from surfaces import P
from works import (COLD, FIRE, GLASS, LIT, Member, bank, block, box, facing, flood, frame, house, lamps, louvres, machines, mains, plaque, plate, prism, runs, storeys, tile, well)
from hulls import freighter

ARMS = [math.radians(90 + 120 * k) for k in range(3)]
GAPS = [math.radians(270 + 120 * k) for k in range(3)]
CROWN_R = 14500.
CEILING = 600.
NAD = np.array([0., 0., 1.])
ZEN = -NAD
CUT = 14.5


def ring(z, k):
    """Truncated triangle: the short sides take the arm roots."""
    out = []
    for phi in ARMS:
        for d in (-CUT, CUT):
            a = phi + math.radians(d)
            out.append((CROWN_R * k * math.cos(a), CROWN_R * k * math.sin(a), z))
    return np.array(out)


def quarter(s, p, rng, tall):
    """A terrace of the city: zones of unlike use between broad avenues."""
    w, h = p.w, p.h
    s.rect(p, 0, 0, w, h, 0, P['graphite'])
    a = 90.
    last = None
    while a < w - 700:
        b = min(a + rng.uniform(1500, 3600), w - 60)
        kind = rng.choice(('towers', 'towers', 'halls', 'plant', 'plate'))
        if kind == last: kind = 'halls' if kind != 'halls' else 'towers'
        last = kind
        # Middle of a side stands higher than its corners.
        rise = .55 + .75 * math.sin(math.pi * min(1., (a + b) * .5 / w)) ** 1.5
        plate(s, p, a, 60, b, h - 60, 0, 46, P['hull2'], 10.)
        g = p.moved(0, 0, 46)
        if kind == 'towers':
            rows = 3 if h > 1500 else 2
            for r in range(rows):
                y0, y1 = 110 + (h - 220) * r / rows, 110 + (h - 220) * (r + 1) / rows - 90
                x = a + 50
                while x < b - 180:
                    ww = min(rng.uniform(190, 620), b - 50 - x)
                    high = tall * rise * rng.choice((130, 190, 260, 340, 460, 760), p=(.2, .25, .2, .17, .12, .06))
                    m = rng.uniform(0, .3) * (y1 - y0)
                    house(s, g, x, y0 + m, x + ww, y1, high, rng, ('hull', 'hull', 'hull2', 'pale', 'dark')[int(rng.integers(5))], mast=high > 500)
                    x += ww + rng.choice((40, 70, 160))
        elif kind == 'halls':
            n = max(1, round((b - a) / 900))
            for i in range(n):
                x0, x1 = a + 50 + (b - a - 60) * i / n, a + (b - a - 60) * (i + 1) / n
                q = tile(g, x0, 120, x1, h - 120, 0)
                high = tall * rng.uniform(150, 330)
                s.slab(g, x0, 120, x1, h - 120, 0, high, P['hull'], top=False)
                f = tile(g, x0, 120, x1, h - 120, high)
                if rng.random() < .5: louvres(s, f, 0, 0, f.w, f.h, 60, rng, P['pale'], P['gap'])
                else: bank(s, f, rng, 900., (20, 60), 40., 'pale' if rng.random() < .5 else 'hull', wells=.3)
                for y0, y1, d in ((120, 121, -1), (h - 121, h - 120, 1)):
                    s.slab(g, x0 + 40, y0 - (22 if d < 0 else 0), x1 - 40, y1 + (22 if d > 0 else 0), high * .42, high * .72, GLASS)
        elif kind == 'plant':
            well(s, g, a + 40, 100, b - 40, h - 100, 130, rng, P['hull2'], P['gap'])
            machines(s, g, a + 200, 240, b - 200, h - 240, 4, 330 * tall, rng, 330., .6)
        else:
            q = tile(g, a + 40, 100, b - 40, h - 100)
            bank(s, q, rng, 1000., (30, 90), 50., 'pale', wells=.35, vents=.2)
        a = b + rng.choice((60, 90, 260))


def crown():
    s = Soup('Crown', 7)
    rng = s.rng

    def wall(tone, **kw): return lambda p, i, j: bank(s, p, rng, 1700., (40, 110), 60., tone, **kw)
    def storey(p, i, j):
        """The deep level between the plates: piers, plant, docks and lit decks."""
        s.rect(p, 0, 0, p.w, p.h, 0, P['gap'])
        mains(s, p, 40, p.h * .05, p.w - 40, p.h * .2, 20, rng, 'x', .8)
        x = 0.
        while x < p.w - 300:
            n = min(rng.uniform(900, 2000), p.w - x)
            r = rng.random()
            g = tile(p, x, 0, x + n, p.h)
            if r < .34: storeys(s, g, 160, p.h * .26, n - 160, p.h * .95, 420, rng, P['hull2'], rng.random() < .75, 96.)
            elif r < .8: machines(s, g, 160, p.h * .24, n - 160, p.h * .96, 10, 700, rng, 300., .95)
            else: louvres(s, g, 160, p.h * .24, n - 160, p.h * .96, 330, rng, P['hull2'], P['gap'])
            # Piers carry the upper plate: broad foot, narrow waist.
            for y0, y1, w, d in ((0, .2, 230, 1010), (.2, .78, 150, 880), (.78, 1., 230, 1010)):
                s.slab(p, x - w * .5, p.h * y0, x + w * .5, p.h * y1, 0, d, P['hull' if w > 200 else 'hull2'], inset=14, bottom=True)
            x += n

    rows = [((CEILING, .97), (-150, 1.), wall('hull2', wells=.1)), ((-150, 1.), (-1100, 1.), wall('pale', wells=.10, lit=.12, alt=.2)),
            ((-1100, .905), (-2650, .905), storey), ((-2650, 1.), (-3900, 1.), wall('hull', wells=.10, lit=.14, alt=.16)), ((-3900, 1.), (-4300, .975), wall('pale', wells=.04))]
    for (z0, k0), (z1, k1), draw in rows: loft(s, np.array([ring(z0, k0), ring(z1, k1)]), draw)
    for z, k0, k1, out in ((-1100, 1., .905, ZEN), (-2650, 1., .905, NAD)):
        loft(s, np.array([ring(z, k0), ring(z, k1)]), lambda p, i, j: bank(s, p, rng, 1200., (20, 60), 50., 'dark', wells=.2), outward=out)
    # The city: three terraces.
    for z, k0, k1, z1, k2, tall in ((-4300, .975, .785, -5450, .77, .8), (-5450, .77, .61, -6800, .60, 1.05), (-6800, .60, .475, -8300, .465, .9)):
        loft(s, np.array([ring(z, k0), ring(z, k1)]), lambda p, i, j: quarter(s, p, rng, tall), outward=ZEN)
        def step(p, i, j):
            x = 0.
            while x < p.w - 100:
                n = min(rng.uniform(1100, 2600), p.w - x)
                g = tile(p, x, 0, x + n, p.h)
                r = rng.random()
                if r < .3: storeys(s, g, 40, p.h * .1, n - 40, p.h * .92, 90, rng, P['hull'], True, 92.)
                elif r < .5: louvres(s, g, 30, 30, n - 30, p.h - 30, 90, rng, P['hull2'], P['gap'])
                else: bank(s, g, rng, 1100., (40, 110), 54., ('hull', 'pale', 'hull2')[int(rng.integers(3))], wells=.2)
                x += n
            x = rng.uniform(400, 2400)
            while x < p.w - 400:
                w = rng.uniform(150, 420)
                s.slab(p, x - w, 0, x + w, p.h * rng.choice((.6, .8, 1.)), 0, rng.uniform(240, 520), P[('hull2', 'hull')[int(rng.integers(2))]], inset=50)
                x += rng.uniform(1700, 4600)
        loft(s, np.array([ring(z, k1), ring(z1, k2)]), step)
    top = ring(-8300, .465)
    facing(s, top, ZEN, P['hull2'], 1300.)
    # Ceiling over the claw: rim, ring beam and hub standing below a dark
    # storey of plant, with radial beams between them.
    loft(s, np.array([ring(CEILING, .97), ring(CEILING, .845)]), lambda p, i, j: bank(s, p, rng, 1700., (30, 80), 60., 'hull', wells=.08, vents=.08), outward=NAD)
    deep = 1000.
    for k0, k1 in ((.845, .665), (.44, .21)):
        a, b = ring(CEILING, k0), ring(CEILING, k1)
        lo, hi = ring(CEILING - deep, k0), ring(CEILING - deep, k1)
        def floor(p, i, j):
            s.rect(p, 0, 0, p.w, p.h, 0, P['gap'])
            n = max(2, round(p.w / 2100.))
            for i in range(n):
                x0, x1 = p.w * i / n + 200, p.w * (i + 1) / n - 200
                machines(s, p, x0, 90, x1, p.h - 90, 0, 620, rng, 330., .9)
                mains(s, p, x0 + (x1 - x0) * .4, 0, x0 + (x1 - x0) * .6, p.h, 620, rng)
            for i in range(1, n):
                x = p.w * i / n + rng.uniform(-160, 160)
                w = rng.uniform(170, 330)
                s.slab(p, x - w, -10, x + w, p.h + 10, 0, deep - 90, P['hull2'], inset=20)
                g = tile(p, x - w + 20, 0, x + w - 20, p.h, deep - 90)
                bank(s, g, rng, 900., (24, 80), 40., 'hull', wells=.16)
            for y in (p.h * .36, p.h * .7): s.slab(p, 0, y - 60, p.w, y + 60, deep * .45, deep * .66, P['dark'], bottom=True, inset=10)
        loft(s, np.array([lo, hi]), floor, outward=NAD)
        def side(p, i, j): bank(s, p, rng, 900., (20, 60), 40., 'dark', wells=.4)
        for x, y, sign in ((a, lo, -1), (b, hi, 1)):
            for j in range(6):
                q = [x[j], x[(j + 1) % 6], y[(j + 1) % 6], y[j]]
                n = np.cross(q[1] - q[0], q[3] - q[0])
                mid = (q[0] + q[1]) * .5 * (1, 1, 0)
                if (n @ mid) * sign < 0: q = [q[1], q[0], q[3], q[2]]
                side(Patch(*q), 0, j)
    loft(s, np.array([ring(CEILING, .665), ring(CEILING, .44)]), lambda p, i, j: bank(s, p, rng, 1500., (40, 120), 60., 'hull' if j % 2 else 'pale', wells=.16, vents=.1), outward=NAD)
    facing(s, ring(CEILING, .21), NAD, P['hull2'])
    # Gussets straddle each arm root.
    for phi in ARMS:
        er, et = np.array([math.cos(phi), math.sin(phi), 0.]), np.array([-math.sin(phi), math.cos(phi), 0.])
        for q in (-1, 1):
            sec = [(9300, 400), (14080, 400), (14080, 1100), (13700, 5000), (12700, 5300), (9300, 1300)]
            block(s, np.array([er * r + NAD * z for r, z in sec]), et * q, 3830, 4270, 'hull', 1000., wells=.15)
    # Names on the three long faces.
    apothem = CROWN_R * math.cos(math.radians(60 - CUT))
    for phi in GAPS:
        er, et = np.array([math.cos(phi), math.sin(phi), 0.]), np.array([-math.sin(phi), math.cos(phi), 0.])
        o = er * apothem + ZEN * 3275
        f = Frame(o, -et, ZEN)
        plaque(s, f, -7300, 0, 1000, 0)
        plaque(s, f, 300, 0, 954, 1)
        for x in (-8000, -6600, -3000, -1000, 1000, 3000): flood(s, f.at(x, -1000, 420), f.at(x, 300, 0), 1.2, 1700.)
    return s


def quays():
    """Fitting-out quays under the long sides, with ships alongside."""
    s = Soup('Pylons', 113)
    rng = s.rng
    lengths = (6400, 7600, 5300, 6900, 7300, 5700)
    for i, phi in enumerate(GAPS):
        for q in (-1, 1):
            a = phi + q * math.radians(25)
            er, et = np.array([math.cos(a), math.sin(a), 0.]), np.array([-math.sin(a), math.cos(a), 0.])
            L = lengths[i * 2 + (q > 0)]
            m = Member(er * 10750 + NAD * 300, er * 10750 + NAD * (600 + L), er)
            prism(s, m, box(0, 0, 1500, 1150, 180), 0, L, P['graphite'], {'*': lambda p: bank(s, p, rng, 800., (30, 100), 60., 'dark', bed='gap', wells=.45, vents=.15)})
            for a0, b0 in ((-1, 0), (1, 0), (0, 1), (0, -1)):
                w, d = (260, 900) if a0 else (900, 240)
                prism(s, m, box(a0 * 830, b0 * 640, w, d, 60), 200, L - 260, P['hull'], {'*': lambda p: bank(s, p, rng, 1200., (20, 60), 40., 'hull', wells=.12, lit=.1)})
            for t, h, k in ((0, 1000, 1.7), (L * .34, 520, 1.42), (L * .67, 430, 1.36), (L - 560, 620, 1.3)):
                poly = box(0, 0, 1500 * k, 1150 * k, 300)
                def wall(p):
                    g = p if abs(p.u @ m.d) < .5 else p.turned()
                    storeys(s, g, 30, 40, g.w - 30, g.h - 40, 60, rng, P['pale'], True, 84.)
                prism(s, m, poly, t, t + h, P['pale'], {2: wall, 6: wall, 0: wall, 4: wall})
            # Fingers and what lies at them.
            for t in (L * .24, L * .54, L * .84):
                for w in (-1, 1):
                    if rng.random() < .2: continue
                    reach = rng.uniform(1500, 2100)
                    f = Member(m.at(w * 700, 0, t), m.at(w * (700 + reach), 0, t), NAD)
                    prism(s, f, box(0, 0, 330, 230, 40), 0, f.L, P['hull2'], {'*': lambda p: bank(s, p, rng, 700., (12, 36), 26., 'hull2', wells=.15)})
                    prism(s, f, box(0, 0, 430, 320, 50), f.L - 300, f.L, P['rust'])
                    if rng.random() < .8:
                        L2 = rng.uniform(900, 1750)
                        y = rng.choice((-1, 1))
                        freighter(s, Member(f.at(y * 420, 0, f.L * .62) - NAD * L2 * .5, f.at(y * 420, 0, f.L * .62) + NAD * L2 * .5, er * y), L2, rng)
            for t in (L * .16, L * .48, L * .80):
                for w in (-1, 1): flood(s, m.at(w * 1000, 480, t), m.at(w * 2100, 0, t + 700), 1.1, 2300.)
            lamps(s, m.at(np.array([-700., 700.]), 0, L + 4), 34., FIRE, NAD)
            prism(s, m, box(0, 0, 420, 420, 60), L, L + 700, P['hull2'], k=(1., .5))
    return s
