"""Command tower and the three solar and radiator wings behind the crown."""
import math
import numpy as np
from kit import Frame, Patch, Soup, loft, shade, unit
from surfaces import P
from works import (COLD, FIRE, GLASS, LIT, OFFICE, PANEL, Member, bank, box, fine, girder, house, lamps, louvres, machines, mains, plate, prism,
                   storeys, tile)

NAD = np.array([0., 0., 1.])
ZEN = -NAD
GAPS = [math.radians(270 + 120 * k) for k in range(3)]
FOOT = -8300.


def tower():
    """Twenty kilometres of command mast. Two armoured cheeks grip a dark
    core of lifts and mains; bridges cross from one to the other."""
    s = Soup('Sail', 17)
    rng = s.rng
    m = Member((0, 0, FOOT + 400), (0, 0, FOOT - 20600), (0, 1, 0))
    # Core, stepped.
    for t0, t1, w, d in ((0, 6200, 4300, 1700), (6200, 11800, 3300, 1300), (11800, 16200, 2300, 980), (16200, 18600, 1400, 700)):
        def flank(p): bank(s, p, rng, 900., (40, 130), 70., 'dark', bed='gap', wells=.45, vents=.18)
        prism(s, m, box(0, 0, w, d), t0, t1, P['graphite'], {'*': flank})
        for q in (-1, 1):
            f = Frame(m.at(-w * .5 * q, d * .5 * q, t0), m.d, np.cross(m.n * q, m.d))
            mains(s, f, 0, w * .12 if q > 0 else -w * .34, t1 - t0, w * .34 if q > 0 else -w * .12, 60, rng, 'x')
        for t in np.arange(t0 + 500, t1 - 200, 1240.): prism(s, m, box(0, 0, w + 160, d + 220, 70), t, t + 190, P['hull2'])
    # Cheeks: they overlap like scales and stop at different heights.
    plan = {-1: ((300, 5200, 4900, 860), (5000, 9900, 4000, 740), (9700, 14600, 3000, 600), (14500, 17500, 1900, 460)),
            1: ((300, 6900, 4900, 860), (6700, 12700, 3700, 700), (12500, 16900, 2500, 520))}
    for q, parts in plan.items():
        for t0, t1, w, thick in parts:
            core = 1700 if t0 < 6000 else 1300 if t0 < 11000 else 980
            y0 = q * (core * .5 + 180)
            y1 = y0 + q * thick
            sec = [(-w * .5, y0), (w * .5, y0), (w * .5, y0 + q * thick * .35), (w * .30, y1), (-w * .36, y1), (-w * .5, y0 + q * thick * .35)]
            if q < 0: sec = sec[::-1]
            def face(p):
                bank(s, p, rng, 1500., (40, 110), 64., 'hull', wells=.12, vents=.06, lit=.10)
            def bevel(p):
                bank(s, p, rng, 1200., (30, 80), 54., 'pale', wells=.12, alt=.2)
            dress = {}
            for i in range(6):
                (a0, b0), (a1, b1) = sec[i], sec[(i + 1) % 6]
                b = abs(b0 + b1) * .5
                dress[i] = face if b > abs(y1) - 1 else (lambda p: s.rect(p, 0, 0, p.w, p.h, 0, P['gap'])) if b < abs(y0) + 1 else bevel
            prism(s, m, sec, t0, t1, P['hull2'], dress, k=(1., .86))
            for t, g in ((t0, 1.), (t1 - 170, .865)): prism(s, m, [(a * g * 1.02, b * g + q * (0 if abs(b) < abs(y0) + 1 else 50)) for a, b in sec], t, t + 170, P['pale' if g == 1. else 'hull2'])
            # Struts hold the cheek off the core.
            for t in np.arange(t0 + 700, t1 - 400, 1500.):
                for a in (-.3, .3): prism(s, Member(m.at(a * w, q * core * .5, t), m.at(a * w, y0, t), m.d), box(0, 0, 340, 420), 0, 180, P['graphite'])
    # Bridges, each its own size, thrown forward of the leading edge.
    decks = ((3300, 1500, 5600, 3000, 0), (7600, 900, 4600, 2500, -300), (10800, 700, 3900, 2100, 260), (13900, 1750, 4500, 2700, -520), (17200, 620, 2300, 1600, 0))
    for k, (t, h, w, d, off) in enumerate(decks):
        n = Member(m.at(off, 0, t), m.at(off, 0, t + h), m.n)
        def wall(p):
            g = p if abs(p.u @ m.d) < .5 else p.turned()
            storeys(s, g, 40, 40, g.w - 40, g.h - 40, 80., rng, P['hull'], k % 2 == 0, 86.)
        poly = box(0, 0, w, d, min(w, d) * .26)
        prism(s, n, poly, 0, h * .30, P['hull2'], {'*': lambda p: bank(s, p, rng, 900., (30, 80), 44., 'hull2', wells=.2)}, k=(.72, 1.))
        prism(s, n, box(0, 0, w * .97, d * .97, min(w, d) * .25), h * .30, h * .74, P['hull'], {'*': wall})
        prism(s, n, poly, h * .74, h, P['pale'], {'*': lambda p: bank(s, p, rng, 900., (30, 80), 44., 'pale', wells=.1)}, k=(1.03, .9))
        f = Frame(n.at(0, 0, h), n.e, n.n) if np.cross(n.e, n.n) @ n.d > 0 else Frame(n.at(0, 0, h), n.n, n.e)
        swap = abs(f.u @ m.e) < .5
        W, D = (d, w) if swap else (w, d)
        for q in (-1, 1):
            x0, x1 = (-W * .40, -W * .06) if q < 0 else (W * .10, W * .40)
            for r in (-1, 1): house(s, f, x0, r * D * .36 - D * .07, x1, r * D * .36 + D * .07, rng.uniform(140, 420), rng, 'hull2', mast=rng.random() < .3)
    # Sensor head: a pair of long arrays and the masthead.
    for t, L, y in ((15300, 2600, 1), (18100, 1900, -1), (19000, 1300, 1)):
        a = Member(m.at(-L, y * 260, t), m.at(L, y * 260, t), m.n * y)
        prism(s, a, box(0, 0, 240, 200, 30), 0, a.L, P['hull2'])
        for x in np.linspace(120, a.L - 520, 6): prism(s, a, box(0, 170, 620, 90, 20), x, x + 380, P['pale'])
    prism(s, m, box(0, 0, 520, 420, 90), 18600, 20300, P['hull'], {'*': lambda p: bank(s, p, rng, 500., (14, 40), 26., 'hull', wells=.2)}, k=(1.4, .7))
    prism(s, m, box(0, 0, 200, 200, 40), 20300, 22600, P['pale'], k=(1., .3))
    lamps(s, m.at(0, 0, 22604.), 40., FIRE, m.d)
    lamps(s, m.at(np.array([2320., -2320.]), 0, np.array([14900., 14900.])), 50., FIRE, m.n)
    # Base: the operations house the mast stands in, with four fins.
    a = (np.arange(12) + .5) * math.pi / 6
    base = Member((0, 0, FOOT + 300), (0, 0, FOOT - 3600), (0, 1, 0))
    for t0, t1, r, tone in ((0, 1150, 5300, 'hull'), (1150, 1500, 4750, 'graphite'), (1500, 2350, 4900, 'pale'), (2350, 2650, 4000, 'graphite'), (2650, 3600, 4150, 'hull2')):
        poly = [(r * math.cos(x), r * .72 * math.sin(x)) for x in a]
        def wall(p, tone=tone):
            g = p if p.w > p.h else p.turned()
            if tone == 'graphite': louvres(s, g, 0, 0, g.w, g.h, 60, rng, P['hull2'], P['gap'])
            elif rng.random() < .45: storeys(s, g, 80, 60, g.w - 80, g.h - 60, 70, rng, P[tone], True, 84.)
            else: bank(s, g, rng, 1000., (30, 90), 50., tone, wells=.2)
        prism(s, base, poly, t0, t1, P[tone], {'*': wall})
        f = Frame(base.at(0, 0, t1), base.e, base.n) if np.cross(base.e, base.n) @ base.d > 0 else Frame(base.at(0, 0, t1), base.n, base.e)
        if tone != 'graphite':
            for i in range(12):
                x = i * math.pi / 6
                o = base.at(r * .86 * math.cos(x), r * .72 * .84 * math.sin(x), t1)
                u = unit(np.cross(base.d, o - base.at(0, 0, t1)))
                house(s, Frame(o, u, np.cross(base.d, u)), -r * .15, -r * .05, r * .15, r * .06, rng.uniform(120, 380), rng, ('hull', 'hull2', 'pale')[i % 3], mast=i % 5 == 0)
    for qa in (-1, 1):
        for qb in (-1, 1):
            p0 = base.at(qa * 3500, qb * 2050, 1800)
            p1 = base.at(qa * 1900, qb * 1000, 8600)
            f = Member(p0, p1, base.e * qa)
            prism(s, f, box(0, 0, 420, 1300, 110), 0, f.L, P['hull2'], {'*': lambda p: bank(s, p, rng, 1000., (24, 70), 44., 'hull2', wells=.2)}, k=(1.5, .55))
    return s


def wings():
    """One boom each, swept to zenith: radiators at the root, solar beyond."""
    s = Soup('Vanes', 19)
    rng = s.rng
    for i, phi in enumerate(GAPS):
        er = np.array([math.cos(phi), math.sin(phi), 0.])
        et = np.array([-math.sin(phi), math.cos(phi), 0.])
        m = Member(er * 8600 + ZEN * 3600, er * 28600 + ZEN * 17600, et)
        L = m.L
        # Boom: closed, stepped, with a root block the size of a town.
        prism(s, m, box(0, 0, 3000, 1700, 260), 0, 2900, P['hull2'], {'*': lambda p: bank(s, p, rng, 1200., (34, 90), 54., 'hull2', wells=.25, lit=.1)}, k=(1.25, 1.))
        for t0, t1, w in ((2900, 9800, 760), (9800, 17200, 600), (17200, L, 440)):
            def side(p):
                if p.w < w * .5: return bank(s, p, rng, 330., (6, 16), 10., 'hull2', wells=.1, vents=.2)
                if abs(p.n @ m.e) > .8: return bank(s, p, rng, 380., (14, 40), 18., 'hull2', bed='gap', wells=.35, vents=.18)
                # Coolant mains along the middle of both broad faces, open to
                # sight between two runs of armour.
                a = p.w * .33
                bank(s, tile(p, 0, 0, a, p.h), rng, 420., (22, 54), 16., 'hull', wells=.22, vents=.12, lit=.05, alt=.2)
                bank(s, tile(p, p.w - a, 0, p.w, p.h), rng, 420., (22, 54), 16., 'hull', wells=.22, vents=.12, lit=.05, alt=.2)
                s.rect(p, a, 0, p.w - a, p.h, 0, P['gap'])
                mains(s, p, a + 12, 30, p.w - a - 8, p.h - 30, 0, rng, share=.9)
                y = np.arange(180., p.h - 120, 640.) + rng.uniform(-90, 90)
                s.slab(p, a - 10, y, p.w - a + 10, y + 64, 0, 62, P['hull2'], inset=8)
                for v in y[1::3]: machines(s, p, a + 8, v + 80, p.w - a - 8, v + 330, 0, 60., rng, size=90., share=.8)
            prism(s, m, box(0, 0, w, w * .9, w * .16), t0, t1, P['hull'], {'*': side})
            prism(s, m, box(0, 0, w * 1.35, w * 1.25, w * .2), t0, t0 + 420, P['pale'], {'*': lambda p: bank(s, p, rng, 300., (8, 26), 12., 'pale', wells=.2, vents=.2)})
        # Tip: the drive that turns the wing, a sensor head and its mast.
        prism(s, m, box(0, 0, 560, 520, 90), L - 60, L + 190, P['pale'], {'*': lambda p: bank(s, p, rng, 260., (10, 30), 16., 'pale', wells=.15)})
        prism(s, m, box(0, 40, 330, 300, 60), L + 190, L + 560, P['hull2'], {'*': lambda p: bank(s, p, rng, 220., (10, 30), 14., 'dark', wells=.4)}, k=(1., .72))
        prism(s, m, box(-150, -150, 110, 110, 20), L + 190, L + 400, P['dark'])
        fine(s).tube(m.at(30, 60, L + 540), m.at(30, 60, L + 1180), 22., P['rail'], seg=8, r1=8.)
        for t in (L + 760, L + 930): fine(s).slab(Frame(m.at(30, 60, t), m.e, np.cross(m.d, m.e)), -90, -9, 90, 9, 0, 14, P['pale'], bottom=True)
        lamps(s, m.at(30, 60, L + 1184), 16., FIRE, m.d)
        # Hinge collars where the leaves take hold, no two alike.
        for t in [3300. + 1840 * k + 825 for k in range(3)] + [9700. + 2850 * k + 1310 for k in range(5)]:
            w = float(np.interp(t, (2900, 9799, 9801, 17199, 17201, L), (760, 760, 600, 600, 440, 440)))
            a = rng.uniform(150, 230)
            prism(s, m, box(0, 0, w * 1.24, w * 1.12, w * .2), t - a, t + a, P['hull2'], {'*': lambda p: bank(s, p, rng, 260., (8, 24), 12., 'hull2', wells=.25, vents=.2)})
            for q in (-1, 1): prism(s, m, box(q * w * .72, 0, w * .34, 210, 30), t - 120, t + 120, P['bronze'])
        for q in (-1, 1):
            # Radiators: three pale leaves, ribbed, fed by a header.
            t = 3300.
            for k in range(3):
                w, reach = 1650., 3500. - 260 * k
                f = Frame(m.at(q * 420, 0, t), m.d, m.e * q)
                leaf(s, f, 0, 0, w, reach, 74., P['white'], rng, ribs=True)
                t += w + 190
            # Solar: rows of blankets in stiff frames, a clear gap between.
            t = 9700.
            for k in range(5):
                w = 2620.
                reach = (5200., 5200., 4900., 4300., 3500.)[k]
                f = Frame(m.at(q * 330, 0, t), m.d, m.e * q)
                leaf(s, f, 0, 0, w, reach, 60., PANEL, rng)
                t += w + 230
    return s


def leaf(s, f, x0, y0, x1, y1, thick, coat, rng, ribs=False):
    """Flat panel on both faces with a frame, spine and edge members."""
    n = max(2, round((y1 - y0) / 870.))
    neck = 260.
    for q in (-1, 1):
        g = Frame(f.at(0, 0, 0), f.u, f.v) if q > 0 else Frame(f.at(0, 0, 0), -f.u, f.v)
        a, b = (x0, x1) if q > 0 else (-x1, -x0)
        for i in range(n):
            c, d = y0 + neck + (y1 - y0 - neck) * i / n + 26, y0 + neck + (y1 - y0 - neck) * (i + 1) / n - 26
            mid = (a + b) * .5
            for u0, u1 in ((a + 60, mid - 50), (mid + 50, b - 60)):
                s.rect(g, u0, c, u1, d, thick * .3, coat)
                if ribs:
                    x = np.linspace(u0 + 30, u1 - 40, 9)
                    s.slab(g, x, c, x + 14, d, thick * .3, thick * .62, P['pale'], inset=3)
    # Frame members are solid through the leaf.
    o = f.moved(0, 0, -thick * .5)
    for a, b, c, d in ((x0, y0 + neck, x0 + 60, y1), (x1 - 60, y0 + neck, x1, y1), ((x0 + x1) * .5 - 70, y0 - 60, (x0 + x1) * .5 + 70, y1), (x0, y0 + neck - 60, x1, y0 + neck + 26), (x0, y1 - 40, x1, y1 + 30)):
        s.slab(o, a, b, c, d, -14 if b == y0 - 60 else 0, thick + (14 if b == y0 - 60 else 0), P['hull2'] if b != y0 - 60 else P['pale'], bottom=True)
    for i in range(1, n):
        y = y0 + neck + (y1 - y0 - neck) * i / n
        s.slab(o, x0, y - 26, x1, y + 26, 4, thick - 4, P['dark'], bottom=True)
