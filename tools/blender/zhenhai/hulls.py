"""Capital hulls in the cradles, and the ordinary ships about the yard."""
import math
import numpy as np
from kit import Frame, Patch, Soup, cap, loft, shade, unit
from surfaces import P
from works import (COLD, FIRE, GLASS, LIT, Member, bank, box, frame, house, lamps, louvres, machines, mains, plate, prism, storeys, tile, well)

ARMS = [math.radians(90 + 120 * k) for k in range(3)]
NAD = np.array([0., 0., 1.])
ZEN = -NAD
HULLS = [dict(name='HullA', seed=51, arm=1, r=9700., z=(13000., 34000.), beam=4200., depth=2300., done=.56, paint='hull'),
         dict(name='HullB', seed=53, arm=2, r=9700., z=(15000., 33000.), beam=3700., depth=2000., done=.24, paint='hull2'),
         dict(name='HullC', seed=55, arm=0, r=9500., z=(18500., 41000.), beam=4000., depth=2200., done=1.05, paint='pale')]
# Fractions of the length, breadth at either end, share of the depth.
LOWER = ((.055, .25, .94, 1., 1.), (.254, .49, 1.02, 1.02, 1.), (.494, .70, .95, .90, .92), (.704, .86, .80, .52, .78), (.864, .965, .46, .16, .56))
UPPER = ((.04, .19, .90, .96, .96), (.194, .43, 1., 1., 1.), (.434, .60, .96, .90, .94), (.604, .79, .82, .62, .80), (.794, .93, .54, .28, .6))


def form(t):
    """Breadth and depth of a hull at a fraction of its length."""
    x = [0, .055, .25, .49, .70, .86, .965, 1]
    return float(np.interp(t, x, [.8, .94, 1.02, 1.02, .92, .52, .16, .1])), float(np.interp(t, x, [.8, 1., 1., 1., .92, .78, .56, .4]))


def bell(s, o, radius, rr, er, et, live):
    """Engine bell: dark throat, segmented shield, cooling rings, solid lip."""
    def cone(a, b, r0, r1, tone, inner=False):
        s.tube(o + ZEN * rr * a, o + ZEN * rr * b, r0 * radius, tone, seg=32, r1=r1 * radius, caps=False, inside=inner)
    cone(-.3, .46, .96, .72, P['dark'])
    cone(.46, 1.56, .72, .98, P['rail'])
    cone(.38, 1.56, .29, .89, P['graphite'], True)
    for t, size, tone in ((.05, .96, 'hull'), (.38, .82, 'rust'), (.72, .84, 'dark'), (1.13, .94, 'dark'), (1.48, 1.015, 'steel')): cone(t, t + .1, size, size, P[tone])
    cone(1.58, 1.62, 1.015, .88, P['hull2'])
    cone(1.54, 1.62, .88, .88, P['dark'], True)
    for t in (.7, 1.02, 1.30, 1.49):
        ri = .29 + (t - .38) * .60 / 1.18
        cone(t, t + .04, ri - .027, ri - .009, P['hull2'], True)
    s.tube(o, o + ZEN * rr * .42, radius * .34, P['gap'], seg=32)
    s.tube(o + ZEN * rr * .42, o + ZEN * rr * .78, radius * .16, P['steel'], seg=16, r1=radius * .05)
    a = np.arange(16) * math.pi / 8
    rays = np.outer(np.cos(a), et) + np.outer(np.sin(a), er)
    s.stick(o + ZEN * rr * .18 + rays * radius * .93, o + ZEN * rr * .77 + rays * radius * .84, rr * .053, P['hull2'])
    s.stick(o + ZEN * rr * .78 + rays * radius * .84, o + ZEN * rr * 1.49 + rays * radius, rr * .045, P['steel'])


def section(lower, B, D):
    if lower: return [(-B * .5, -D * .05), (-B * .47, -D * .24), (-B * .26, -D * .5), (B * .26, -D * .5), (B * .47, -D * .24), (B * .5, -D * .05)]
    return [(B * .5, D * .09), (B * .5, D * .20), (B * .31, D * .42), (-B * .31, D * .42), (-B * .5, D * .20), (-B * .5, D * .09)]


def hull(spec):
    """Bow to nadir, keel to the arm. Plating advances aft from the bow."""
    s = Soup(spec['name'], spec['seed'])
    rng = s.rng
    phi = ARMS[spec['arm']]
    er, et = np.array([math.cos(phi), math.sin(phi), 0.]), np.array([-math.sin(phi), math.cos(phi), 0.])
    z0, z1 = spec['z']
    m = Member(er * spec['r'] + NAD * z0, er * spec['r'] + NAD * z1, -er)
    B, D, L, done, tone = spec['beam'], spec['depth'], m.L, spec['done'], spec['paint']
    front = 1. - done
    # Core: visible along the waterline of a finished ship, everywhere aft
    # on one that is still in frame.
    for t0, t1, w, d in ((.03, .30, .84, .34), (.30, .62, .88, .38), (.62, .84, .62, .30), (.84, .97, .26, .22)):
        prism(s, m, box(0, D * .02, B * w, D * d, D * .04), L * t0, L * t1, P['graphite'],
              {'*': lambda p: bank(s, p, rng, 700., (30, 110), 60., 'dark', bed='gap', wells=.5, vents=.12, lit=.12)})
    for lower, plan in ((True, LOWER), (False, UPPER)):
        for t0, t1, k0, k1, kd in plan:
            sec = [(a, b * kd) for a, b in section(lower, B, D)]
            coat = tone if lower or tone != 'pale' else 'pale'
            if lower and tone == 'pale': coat = 'hull'
            def skin(p, coat=coat): bank(s, p, rng, 1300., (24, 76), 44., coat, wells=.08, vents=.05, alt=.16)
            if t0 >= front + .06 or done >= 1:
                prism(s, m, sec, L * t0, L * t1, P['graphite'], {'*': skin}, k=(k0, k1))
                # A raised collar at the after edge covers the joint.
                prism(s, m, [(a, b + math.copysign(26, b)) for a, b in sec], L * t0, L * t0 + 150, P['hull2'], k=(k0 * 1.012, k0 * 1.012))
                continue
            # In frame: ribs, stringers, and plates where they are ready.
            n = max(2, round((t1 - t0) * L / 330.))
            ts = np.linspace(t0, t1, n + 1)
            pts = np.array([m.at(np.array([a for a, _ in sec]) * k, np.array([b for _, b in sec]) * k, L * t) for t, k in zip(ts, np.interp(ts, (t0, t1), (k0, k1)))])
            for i in range(n + 1):
                heavy = 1.5 if i % 4 == 0 else 1.
                r = pts[i]
                s.stick(r[:-1], r[1:], 62 * heavy, P['primer' if i % 4 else 'hull2'], h=130 * heavy)
                s.stick(m.at(sec[0][0] * .6, sec[0][1], L * ts[i]), r[0], 50 * heavy, P['hull2'], h=110)
                s.stick(m.at(sec[-1][0] * .6, sec[-1][1], L * ts[i]), r[-1], 50 * heavy, P['hull2'], h=110)
            for j in range(len(sec)): s.stick(pts[:-1, j], pts[1:, j], 90., P['steel'], h=90.)
            for i in range(0, n, 1):
                t = (ts[i] + ts[i + 1]) * .5
                cover = float(np.clip((t - front) / .16 + .5, 0, 1)) + .05
                for j in range(len(sec) - 1):
                    a, b, c, d = pts[i, j], pts[i, j + 1], pts[i + 1, j + 1], pts[i + 1, j]
                    mid = (a + b + c + d) * .25 - m.at(0, 0, L * t)
                    if np.cross(b - a, d - a) @ mid < 0: a, b, c, d = b, a, d, c
                    if rng.random() > cover: continue
                    p = Patch(a, b, c, d)
                    lot = P[(coat, coat, 'primer', 'steel')[int(rng.integers(4))]]
                    k = max(1, round(p.w / 420))
                    for x in range(k):
                        if rng.random() < .88: plate(s, p, p.w * x / k + 8, 8, p.w * (x + 1) / k - 8, p.h - 8, 20, 56, shade(lot, rng.uniform(.85, 1.12)), 9.)
                    s.add(np.array([a, d, c, b])[None], P['graphite'])
    # Staging decks between the open frames.
    if done < 1:
        for b0 in (-.30, .27):
            for t in np.arange(.08, front, .055):
                w = B * rng.uniform(.5, .8)
                f = Frame(m.at(-w * .5, D * b0, L * t), m.e, m.d) if np.cross(m.e, m.d) @ m.n > 0 else Frame(m.at(-w * .5, D * b0, L * t), m.d, m.e)
                q = (w, 520) if abs(f.u @ m.e) > .5 else (520, w)
                s.slab(f, 0, 0, q[0], q[1], -20, 20, P['hull2'], bottom=True)
                machines(s, f, 20, 20, q[0] - 20, q[1] - 20, 20, 130, rng, 150., .5)
    # Prow: two cheeks with the bore between them.
    if front < .9:
        for q in (-1, 1):
            sec = [(q * B * .03, -D * .16), (q * B * .15, -D * .13), (q * B * .15, D * .10), (q * B * .03, D * .16)]
            prism(s, m, sec if q > 0 else sec[::-1], L * .80, L * 1.0, P[tone], {'*': lambda p: bank(s, p, rng, 900., (20, 60), 40., tone, wells=.1)}, k=(1.5, .62))
            prism(s, m, sec if q > 0 else sec[::-1], L * .965, L * .975, P['rust'], k=(.86, .86))
        prism(s, m, box(0, 0, B * .10, D * .14), L * .8, L * .955, P['gap'])
    if done >= 1:
        # Citadel, stepped along the back, and the long trench ahead of it.
        f = Frame(m.at(0, D * .42, 0), m.d, np.cross(m.n, m.d))
        house(s, f, L * .20, -B * .17, L * .40, B * .17, D * .16, rng, 'hull')
        house(s, f.moved(0, 0, D * .10), L * .225, -B * .12, L * .335, B * .12, D * .24, rng, 'pale')
        house(s, f.moved(0, 0, D * .26), L * .24, -B * .07, L * .285, B * .07, D * .24, rng, 'hull', mast=True)
        house(s, f.moved(0, 0, D * .22), L * .345, -B * .06, L * .375, B * .06, D * .12, rng, 'hull2', mast=True)
        well(s, f.moved(0, 0, -4), L * .445, -B * .13, L * .585, B * .13, 90, rng, P['hull2'], P['gap'])
        # Broadside blisters with their galleries.
        for q in (-1, 1):
            for t0, t1 in ((.21, .29), (.305, .37), (.45, .52)):
                b = Member(m.at(q * B * .49, D * .145, L * t0), m.at(q * B * .49, D * .145, L * t1), m.e * q)
                prism(s, b, box(0, 90, D * .13, 300, 60), 0, b.L, P['hull2'], {4: lambda p: storeys(s, p if p.w > p.h else p.turned(), 30, 20, max(p.w, p.h) - 30, min(p.w, p.h) - 20, 40, rng, P['pale'], True, 70.)})
    # Stern block and bells.
    prism(s, m, box(0, 0, B * .86, D * .82, D * .16), L * .008, L * .05, P['hull2'], {'*': lambda p: bank(s, p, rng, 800., (24, 80), 44., 'hull2', wells=.3)})
    prism(s, m, box(0, 0, B * .74, D * .70, D * .14), 0, L * .01, P['graphite'])
    kb, kd = form(0.)
    for a, y in ((0, 0), (-.29, .22), (.29, .22), (-.29, -.22), (.29, -.22)):
        bell(s, m.at(a * B, y * D, 10), D * .2 * (.98 if a == 0 else .72), D * .2, er, et, done >= 1)
    # Running lights on a ship that has power.
    if done >= 1:
        for t in (.12, .3, .5, .66): lamps(s, m.at(np.array([-1, 1]) * B * .5 * form(t)[0] * 1.01, D * .145, L * t), 24., COLD, m.n)
    return s


def freighter(s, m, L, rng):
    """Yard traffic: a keel, a drive block, cargo or tanks, and a small bridge."""
    w = L * rng.uniform(.13, .19)
    tone = ('hull', 'pale', 'hull2', 'rust')[int(rng.integers(4))]
    prism(s, m, box(0, 0, w * .5, w * .36), L * .05, L * .92, P['graphite'])
    prism(s, m, box(0, 0, w * 1.05, w * .8, w * .16), L * .02, L * .19, P[tone])
    prism(s, m, box(0, 0, w * .85, w * .62, w * .1), L * .19, L * .23, P['dark'])
    for q in (-1, 0, 1): s.tube(m.at(q * w * .32, 0, L * .02), m.at(q * w * .32, 0, -L * .03), w * .11, P['gap'], seg=10, r1=w * .15)
    kind = rng.integers(3)
    n = int(rng.integers(3, 6))
    for i in range(n):
        a, b = L * (.25 + .5 * i / n), L * (.25 + .5 * (i + .88) / n)
        if kind == 0:
            for q in (-1, 1): prism(s, m, box(q * w * .42, 0, w * .62, w * .78, w * .05), a, b, P[('hull2', 'pale', 'rust', 'hull')[int(rng.integers(4))]])
        elif kind == 1:
            for q in (-1, 1): s.tube(m.at(q * w * .42, 0, a), m.at(q * w * .42, 0, b), w * .34, P['white' if i % 2 else 'pale'], seg=12)
        else: prism(s, m, box(0, 0, w * 1.2, w * .7, w * .12), a, b, shade(P[tone], .9 + .06 * i))
    prism(s, m, box(0, 0, w * .9, w * .74, w * .18), L * .77, L * .93, P[tone])
    prism(s, m, box(0, w * .38, w * .5, w * .3, w * .06), L * .84, L * .92, P['pale'])
    prism(s, m, box(0, 0, w * .86, w * .7, w * .18), L * .93, L, P[tone], k=(1., .45))
    lamps(s, m.at(np.array([-w * .5, w * .5]), 0, L * .12), w * .05, COLD, m.n)
