"""Building arms, their knuckles, the tie triangle and the cradles.

An arm is three layers, legible from sixty kilometres: a split armoured back,
a dark band of frames and plant, and the pair of ways that carry a hull.
It is built in lengths of five to seven kilometres with open joints between.
"""
import math
import numpy as np
from kit import Frame, Patch, Soup, cap, loft, shade, unit
from surfaces import P
from works import (COLD, FIRE, GLASS, LIT, Member, bank, block, box, flood, frame, girder, house, lamps, louvres, machines, mains, plaque, plate, prism, storeys, tile)

ARMS = [math.radians(90 + 120 * k) for k in range(3)]
NAD = np.array([0., 0., 1.])
ZEN = -NAD
# Axis of an arm in (radius, z): root, elbow, wrist, claw, tip.
ROOT, ELBOW, WRIST, CLAW, TIP = (10700., -1500.), (15500., 9000.), (15500., 44000.), (8700., 65200.), (7500., 69400.)


def radial(phi):
    return np.array([math.cos(phi), math.sin(phi), 0.])


def tangent(phi):
    return np.array([-math.sin(phi), math.cos(phi), 0.])


def point(phi, rz, a=0.):
    return radial(phi) * rz[0] + tangent(phi) * a + NAD * rz[1]


def member(phi, a, b):
    """Straight run between two (radius, z) stations, back side outward."""
    p, q = point(phi, a), point(phi, b)
    d = unit(q - p)
    out = radial(phi) - (radial(phi) @ d) * d
    return Member(p, q, out)


def length(s, m, t0, t1, w, k, rng, hall=False, wings=(0, 0), way=True, tone='hull', number=None):
    """One length of an arm, w wide, k the scale of its depth."""
    L = t1 - t0
    half = w * .5
    trough = w * .085 if hall else w * .075
    top, brow, base = 1500. * k, 860. * k, 330. * k
    # The back: two armoured shells either side of a service trough.
    for q in (-1, 1):
        sec = [(q * half, base), (q * trough, base), (q * trough, top), (q * w * .345, top), (q * half, brow)]
        if q > 0: sec = sec[::-1]
        def shell(p, q=q):
            bank(s, p, rng, 1900. * k, (34., 90.), 60., tone, wells=.07, vents=.05, alt=.13)
        def slope(p):
            bank(s, p, rng, 1700. * k, (30., 80.), 60., 'pale' if tone == 'hull' else tone, wells=.10, vents=.04, alt=.18)
        def edge(p):
            # The rim is lived in: galleries behind the armour lip.
            h = min(p.w, p.h)
            g = p if p.w > p.h else p.turned()
            x = 0.
            while x < g.w - 200:
                n = min(rng.uniform(700, 2100), g.w - x)
                if rng.random() < .34 and h > 260: storeys(s, g, x + 30, h * .12, x + n - 30, h * .88, 60., rng, P['hull2'], rng.random() < .75, 70.)
                else: bank(s, tile(g, x, 0, x + n, h), rng, 900., (30., 80.), 50., tone, wells=.15)
                x += n
        # Sides in order round the section: found by their mean place.
        n = len(sec)
        dress = {}
        for i in range(n):
            (a0, b0), (a1, b1) = sec[i], sec[(i + 1) % n]
            a, b = (a0 + a1) * .5, (b0 + b1) * .5
            if b > top - 1: dress[i] = shell
            elif abs(a) > half - 1: dress[i] = edge
            elif b > brow: dress[i] = slope
            elif abs(a) < trough + 1: dress[i] = lambda p: s.rect(p, 0, 0, p.w, p.h, 0, P['graphite'])
        prism(s, m, sec, t0, t1, P['hull2'], dress)
        # A frame closes each end of the shell.
        for t in (t0, t1 - 120.):
            o = [(a * 1.008, b if b < base + 1 else b + 40.) for a, b in sec]
            prism(s, m, o, t, t + 120., P['hull2'])
    f = m.face(b=base + 260. * k)
    s.rect(f, t0, -trough, t1, trough, 0, P['gap'])
    mains(s, f, t0, -trough + 10, t1, -trough * .35, 0, rng, 'x')
    machines(s, f, t0 + 200, -trough * .3, t1 - 200, trough - 12, 0, 620. * k, rng, 190.)
    for t in np.arange(t0 + rng.uniform(500, 1100), t1 - 400, rng.uniform(1100, 1700)):
        prism(s, m, box(0, top - 150 * k, trough * 2.1, 260 * k), t, t + 210., P['hull'])
    if hall:
        # Fabrication hall across the trough, long lights in its roof.
        a, b = t0 + L * rng.uniform(.10, .2), t1 - L * rng.uniform(.12, .3)
        hw, hh = w * .2, 560. * k
        sec = [(-hw, top - 80), (hw, top - 80), (hw, top + hh * .55), (hw * .62, top + hh), (-hw * .62, top + hh), (-hw, top + hh * .55)]
        def wall(p):
            g = p if p.w > p.h else p.turned()
            storeys(s, g, 60, g.h * .2, g.w - 60, g.h * .8, 55., rng, P['hull2'], True, 80.)
            for y0, y1 in ((0, g.h * .2), (g.h * .8, g.h)): plate(s, g, 0, y0, g.w, y1, 0, 55, P['hull'])
        prism(s, m, sec, a, b, P['hull'], {1: wall, 5: wall, 2: lambda p: bank(s, p, rng, 1100., (24, 60), 40., 'pale'), 4: lambda p: bank(s, p, rng, 1100., (24, 60), 40., 'pale'),
                                             3: lambda p: bank(s, p, rng, 1300., (30, 90), 50., 'hull', wells=.3)}, cuts=())
        for t in np.linspace(a, b - 130, max(3, int((b - a) / 1100))):
            prism(s, m, [(x * 1.03, y + (30 if y > top else 0)) for x, y in sec], t, t + 130., P['hull2'])
    # The dark band: core, frames and mains.
    core = w * .37
    prism(s, m, box(0, (base - 720 * k) * .5, core * 2, base + 720 * k), t0 - 260, t1 + 260, P['graphite'],
          {1: lambda p: bank(s, p, rng, 800., (30, 90), 60., 'dark', bed='gap', wells=.42, vents=.2),
           3: lambda p: bank(s, p, rng, 800., (30, 90), 60., 'dark', bed='gap', wells=.42, vents=.2),
           0: lambda p: bank(s, p, rng, 1000., (30, 90), 60., 'hull2', wells=.3, vents=.1) if not way else s.rect(p, 0, 0, p.w, p.h, 0, P['graphite'])}, ends=(False, False))
    n = max(3, round(L / 1150.))
    pitch = L / n
    for i in range(n + 1):
        t = t0 + pitch * i - 130 if 0 < i < n else (t0 if i == 0 else t1 - 260)
        for q in (-1, 1):
            sec = [(q * core * .96, -760 * k), (q * half * .93, -760 * k), (q * half * .99, base + 10), (q * core * .96, base + 10)]
            prism(s, m, sec if q > 0 else sec[::-1], t, t + 260., P['hull2'], ends=(True, True))
    for q in (-1, 1):
        # u along the member; n points outward from the core's flank.
        g = Frame(m.at(q * core, 0, 0), m.d, np.cross(m.e * q, m.d))
        sign = 1 if (g.v @ m.n) > 0 else -1
        y0, y1 = sorted((sign * -640 * k, sign * (base - 60)))
        mains(s, g, t0, y0, t1, y0 + (y1 - y0) * .34, 40., rng, 'x', .8)
        for i in range(n):
            a, b = t0 + pitch * i + 180, t0 + pitch * (i + 1) - 180
            if rng.random() < .5: machines(s, g, a, y0 + (y1 - y0) * .42, b, y1, 40., (half - core) * .8, rng, 210.)
            elif rng.random() < .5: storeys(s, g, a, y0 + (y1 - y0) * .45, b, y1, (half - core) * .55, rng, P['hull2'], rng.random() < .7, 72.)
    # The ways. A bare hull rides between them on bogies.
    if way:
        for q in (-1, 1):
            sec = box(q * w * .325, -1130 * k, w * .21, 860 * k, 130 * k)
            prism(s, m, sec, t0, t1, P['hull2'], {2: lambda p: bank(s, p, rng, 1000., (24, 60), 44., 'hull2', wells=.2),
                                                  0: lambda p: bank(s, p, rng, 1300., (24, 60), 44., 'hull', wells=.12),
                                                  6: lambda p: bank(s, p, rng, 1000., (24, 60), 44., 'hull2', wells=.2)})
            for t in (t0, t1 - 150): prism(s, m, box(q * w * .325, -1130 * k, w * .21 + 70, 860 * k + 70, 130 * k), t, t + 150, P['hull'])
        g = m.face(b=-730 * k)
        g = Frame(g.o, g.u, -g.v)
        a = w * .215
        s.rect(g, t0, -a, t1, a, 0, P['gap'])
        ts = np.arange(t0 + 60, t1 - 100, 330.)
        s.slab(g, ts, -a, ts + 90, a, 0, 90, P['dark'], inset=12)
        for x in (-.72, -.60, .60, .72): s.slab(g, t0, a * x - 26, t1, a * x + 26, 80, 170, P['steel'])
        mains(s, g, t0, -a * .5, t1, -a * .14, 60, rng, 'x')
        machines(s, g, t0 + 150, -a * .1, t1 - 150, a * .5, 60, 420 * k, rng, 240., .6)
        for t in np.arange(t0 + rng.uniform(300, 900), t1 - 500, rng.uniform(1500, 2300)):
            for x in (-.66, .66):
                s.slab(g, t, a * x - 150, t + 420, a * x + 150, 170, 330, P['rust'], inset=26, bottom=True)
                s.slab(g, t + 90, a * x - 90, t + 330, a * x + 90, 330, 430, P['graphite'], inset=18)
    # Sponsons: workshops bracketed off the flanks.
    for q, share in zip((-1, 1), wings):
        if not share: continue
        a = t0 + L * rng.uniform(.08, .9 - share)
        b = a + L * share
        ww = w * rng.uniform(.13, .19)
        sec = [(q * half * .97, 120 * k), (q * (half + ww * .72), 120 * k), (q * (half + ww), 380 * k), (q * (half + ww), 700 * k), (q * half * .97, 940 * k)]
        if q < 0: sec = sec[::-1]
        def flank(p):
            g = p if p.w > p.h else p.turned()
            storeys(s, g, 40, 10, g.w - 40, g.h - 10, 50., rng, P['hull'], True, 74.)
        dress = {}
        for i in range(5):
            (a0, b0), (a1, b1) = sec[i], sec[(i + 1) % 5]
            if min(abs(a0), abs(a1)) > half + ww - 1: dress[i] = flank
            elif (b0 + b1) * .5 > 700 * k: dress[i] = lambda p: bank(s, p, rng, 1000., (24, 70), 44., 'pale', wells=.25)
            else: dress[i] = lambda p: bank(s, p, rng, 1000., (24, 60), 44., 'hull2', wells=.2)
        prism(s, m, sec, a, b, P['hull2'], dress)
        for t in np.linspace(a + 60, b - 240, max(2, int((b - a) / 1200))):
            sec2 = [(q * half * .9, -520 * k), (q * (half + ww * .7), 150 * k), (q * half * .9, 150 * k)]
            prism(s, m, sec2 if q > 0 else sec2[::-1], t, t + 180, P['hull2'])
        lamps(s, m.at(q * (half + ww + 6), 540 * k, np.array([a + 60, b - 60])), 26., COLD, m.e * q)


def limb(s, m, cuts, widths, depths, rng, gap=210., **kw):
    for i in range(len(cuts) - 1):
        opt = {k: v[i] if isinstance(v, (list, tuple)) else v for k, v in kw.items()}
        length(s, m, cuts[i] + gap * .5, cuts[i + 1] - gap * .5, widths[i], depths[i], rng, **opt)
        if not i: continue
        # Strakes lap each joint: the arm is one beam, not a string of cars.
        w, k = min(widths[i - 1], widths[i]), min(depths[i - 1], depths[i])
        reach = rng.uniform(900, 1900)
        for q in (-1, 1):
            for a, b, x, y in ((q * w * .5, 560 * k, 260, 360 * k), (q * w * .22, 1540 * k, w * .11, 150)):
                prism(s, m, box(a, b, x, y, 40), cuts[i] - reach * rng.uniform(.5, 1), cuts[i] + reach * rng.uniform(.5, 1), P['hull2'],
                      {'*': lambda p: bank(s, p, rng, 900., (14, 40), 26., 'hull2', wells=.1)})


def knee(s, phi, before, at, after, w, deep, rng):
    """Fixed joint: plated webs either side of a dark core, filled inside the
    bend so the load has somewhere to go."""
    er, et = radial(phi), tangent(phi)
    flat = lambda rz: er * rz[0] + NAD * rz[1]
    e = np.array(at)
    d1, d2 = unit(e - np.array(before)), unit(np.array(after) - e)
    # Outward side of each run, in (radius, z).
    n1, n2 = np.array([d1[1], -d1[0]]), np.array([d2[1], -d2[0]])
    b = unit(n1 + n2)
    def outline(k, far):
        o, i = deep * k, deep * k * .96
        pts = [e - d1 * far + n1 * o, e - d1 * far * .28 + unit(n1 * 3 + b) * o * 1.06, e + b * o * 1.10, e + d2 * far * .28 + unit(n2 * 3 + b) * o * 1.06, e + d2 * far + n2 * o,
               e + d2 * far * 1.25 - n2 * i, e - d1 * far * 1.25 - n1 * i]
        return np.array([flat(p) for p in pts])
    far = deep * 1.28
    block(s, outline(.93, far), et, -w * .33, w * .33, 'dark', 900., wells=.35, vents=.2)
    for q in (-1, 1):
        for a0, a1, k, tone in ((.10, .27, 1.05, 'hull'), (.33, .47, 1.1, 'hull'), (.49, .545, .98, 'hull2')):
            block(s, outline(k, far * (1.06 if k > 1 else .92)), et, *sorted((q * w * a0, q * w * a1)), tone, 1100., wells=.12, vents=.05)
        # Lifts and mains climb the web, clear of its skin.
        f = Frame(flat(e) + et * q * w * .545, flat(d2) * q, np.cross(et * q, flat(d2) * q))
        machines(s, f, -deep * .7, -deep * .62, deep * .7, deep * .55, 0, 420, rng, 420., .55)
        lamps(s, flat(e) + et * q * (w * .545 + 30), 60., FIRE, et * q)


def arm(index):
    s = Soup('Arm%d' % index, 101 + index)
    rng = s.rng
    phi = ARMS[index]
    er, et = radial(phi), tangent(phi)
    # Shoulder: short, deep, no ways. Its back plates over the crown's rim.
    m = member(phi, ROOT, ELBOW)
    limb(s, m, [900., 5200., m.L - 1650.], [7500., 7100.], [1.12, 1.18], rng, way=False, wings=[(0, 0), (0, 0)], hall=[False, False])
    knee(s, phi, ROOT, ELBOW, WRIST, 7000., 1720., rng)
    # Raking braces from the ceiling to the ways.
    for q in (-1, 1):
        b = Member(point(phi, (8300., 300.), q * 2300.), point(phi, (13750., 13300.), q * 1900.), radial(phi) * .3 + tangent(phi) * q)
        prism(s, b, box(0, 0, 820., 560., 90.), 0, b.L, P['hull2'], {'*': lambda p: bank(s, p, rng, 1300., (16, 50), 36., 'hull2', wells=.14)}, k=(1.25, .9))
        for t in np.arange(1500, b.L - 1400, 2100.): prism(s, b, box(0, 0, 980., 720., 110.), t, t + 260, P['hull'])
        prism(s, b, box(0, 0, 1500., 1000., 160.), b.L - 1500, b.L + 200, P['hull'], {'*': lambda p: bank(s, p, rng, 800., (16, 50), 36., 'hull', wells=.2)}, k=(.7, 1.15))
    # The building length. Arms differ in where their halls and shops sit.
    m = member(phi, ELBOW, WRIST)
    plans = [([1750., 7900., 13400., 20600., 26000., 33300.], [6500., 6050., 6350., 5750., 5500.], (0, 1, 0, 1, 0), ((.7, 0), (0, .62), (.55, .6), (0, 0), (.6, 0))),
             ([1750., 6900., 14100., 19300., 27000., 33300.], [6400., 6400., 5900., 6000., 5400.], (1, 0, 0, 1, 0), ((0, .6), (.66, .5), (0, 0), (.7, 0), (0, .55))),
             ([1750., 8600., 13800., 19700., 25200., 33300.], [6550., 5950., 6200., 5650., 5650.], (0, 0, 1, 0, 1), ((.6, .5), (0, 0), (.62, 0), (0, .6), (.5, .5)))]
    cuts, widths, halls, wings = plans[index]
    limb(s, m, cuts, widths, [1.08, 1.04, 1.04, .98, .94], rng, hall=halls, wings=list(wings))
    knee(s, phi, ELBOW, WRIST, CLAW, 5500., 1460., rng)
    # The number of the ways, on both ends of the back.
    for t, k in ((3600., 1.08), (30400., .94)):
        a = widths[0 if t < 9e3 else -1] * .205
        f = Frame(m.at(-a, 1500. * k + 92., t), -m.e, m.d)
        f = f if f.n @ m.n > 0 else Frame(f.o, m.e, m.d)
        plaque(s, f, 0, 0, 1050., 3, index)
        for q in (-1, 1): flood(s, f.at(q * 700., -900., 260.), f.at(q * 200., 250., 0), 1.3, 1500.)
    # The claw steps down in four lengths and ends in a fender, not a point.
    m = member(phi, WRIST, CLAW)
    limb(s, m, [1500., 7300., 12600., 17400., m.L], [4900., 4100., 3300., 2600.], [.86, .74, .62, .5], rng, way=[True, True, False, False], tone='hull',
         wings=[(.5, .5), (0, 0), (0, 0), (0, 0)], hall=False, gap=360.)
    j = member(phi, CLAW, TIP)
    sec = box(0, 0, 2500., 1250., 260.)
    prism(s, j, sec, 100., 1500., P['rust'], {'*': lambda p: bank(s, p, rng, 900., (20, 60), 40., 'rust', bed='dark', wells=.05, alt=0.)})
    prism(s, j, box(0, 0, 2100., 1000., 200.), 1500., 1900., P['graphite'])
    prism(s, j, box(0, -60, 2700., 1500., 320.), 1900., j.L - 700, P['hull2'], {'*': lambda p: bank(s, p, rng, 900., (30, 80), 40., 'hull2', wells=.2)})
    prism(s, j, box(0, -60, 2700., 1500., 320.), j.L - 700, j.L, P['pale'], k=(1., .72))
    lamps(s, j.at(np.array([-900., 900.]), 0, j.L + 4), 60., FIRE, j.d)
    # Bollard blocks along the inner faces of the fender head.
    g = j.face(b=-810.)
    g = Frame(g.o, g.u, -g.v)
    for x in np.arange(2000, j.L - 800, 480.): s.slab(g, x, -900, x + 260, 900, 0, 230, P['graphite'], inset=40)
    return s


def ties():
    """The triangle that keeps the claw square, and the spokes that hold the
    launch rail at its middle."""
    s = Soup('Ties', 109)
    rng = s.rng
    kr, kz = WRIST
    for i in range(3):
        a, b = point(ARMS[i], (kr - 250, kz)), point(ARMS[(i + 1) % 3], (kr - 250, kz))
        out = unit((a + b) * NAD.dot(NAD) * .5 - NAD * ((a + b) @ NAD) * .5)
        m = Member(a, b, out)
        w, d = 1500., 2100.
        girder(s, m, d, w, 430., rng, bay=2150., t0=3300., t1=m.L - 3300., tone='hull', web='hull2')
        # Haunches: solid, splayed, stepping down on to the girder.
        for t0, t1, k0, k1 in ((1700., 2500., 1.7, 1.7), (2500., 4300., 1.52, 1.12)):
            for flip in (0, 1):
                a0, a1 = (t0, t1) if not flip else (m.L - t1, m.L - t0)
                prism(s, m, box(0, 0, d, w, 200.), a0, a1, P['hull'], {'*': lambda p: bank(s, p, rng, 1200., (30, 80), 50., 'hull', wells=.15)},
                      k=(k0, k1) if not flip else (k1, k0))
        # Traffic node at mid span: decks round a dark core.
        c = m.L * .5
        prism(s, m, box(0, 0, 2700., 2100., 300.), c - 1900, c + 1900, P['graphite'], {'*': lambda p: bank(s, p, rng, 700., (30, 70), 44., 'dark', wells=.4)})
        for t0, t1, k in ((-1700, -900, 1.), (-700, 500, 1.18), (720, 1650, .96)):
            prism(s, m, box(0, 0, 3100. * k, 2500. * k, 360.), c + t0, c + t1, P['pale'],
                  {j: (lambda p: storeys(s, p if p.w > p.h else p.turned(), 60, 60, max(p.w, p.h) - 60, min(p.w, p.h) - 60, 60., rng, P['hull'], True, 80.)) if j in (2, 6) else
                      (lambda p: bank(s, p, rng, 900., (24, 70), 40., 'pale', wells=.2)) for j in range(8)})
        # The spoke to the rail.
        k = Member((a + b) * .5 - out * 1100., -out * 0 + NAD * kz + out * 1500., NAD)
        girder(s, k, 1100., 1250., 330., rng, bay=1500., t0=0., t1=k.L, tone='hull2', web='graphite')
        lamps(s, m.at(0, np.array([1480., 1480.]), np.array([c - 1500, c + 1450])), 46., COLD, out)
    return s


def cradles(specs, form):
    """Clamps from the ways to each hull, and travelling portals."""
    s = Soup('Cradles', 61)
    rng = s.rng
    for spec in specs:
        phi = ARMS[spec['arm']]
        er, et = radial(phi), tangent(phi)
        z0, z1 = spec['z']
        r, beam, depth, done = spec['r'], spec['beam'], spec['depth'], spec['done']
        for t in (.10, .27, .46, .63):
            z = z0 + (z1 - z0) * t
            kb, kd = form(t)
            top, foot = WRIST[0] - 1450., r + depth * .5 * kd - 40.
            for q in (-1, 1):
                a0, a1 = q * 1750., q * beam * .5 * kb * .60
                p0, p1 = er * top + et * a0 + NAD * z, er * foot + et * a1 + NAD * z
                m = Member(p0, p1, NAD)
                # Bracket, waist and shoe, with a web behind to take the thrust.
                worn = lambda tone: {'*': lambda p: bank(s, p, rng, 700., (14, 44), 28., tone, bed='dark', wells=.2, alt=0. if tone == 'rust' else .1)}
                prism(s, m, box(0, 0, 760., 1250., 120.), -250., m.L * .22, P['hull2'], worn('hull2'), k=(1.15, .85))
                prism(s, m, box(0, 0, 470., 760., 80.), m.L * .22, m.L * .80, P['hull2'], worn('hull2'), k=(1., .86))
                prism(s, m, box(0, 0, 540., 830., 80.), m.L * .56, m.L * .66, P['rust'])
                prism(s, m, box(0, 0, 900., 1500., 140.), m.L * .80, m.L + 30, P['hull'], worn('hull'), k=(.62, 1.))
                if t > .2: flood(s, m.at(0, 640., m.L * .55), er * foot + et * q * beam * .42 + NAD * (z + 1500), 1.1, 3000.)
                flood(s, m.at(0, -640., m.L * .55), er * foot + et * q * beam * .42 + NAD * (z - 1500), 1.1, 3000.)
                b = Member(p0 + NAD * 2300., p0 + (p1 - p0) * .6 + NAD * 200., er)
                prism(s, b, box(0, 0, 330., 420., 60.), 0, b.L, P['graphite'])
        if done >= 1.: continue
        # Portals: C frames of box section that run on the ways.
        front = 1. - done
        for t, reach in ((front * .30, 1.), (front * .72, 1.06), (front + .12, 1.03)):
            z = z0 + (z1 - z0) * t
            kb, kd = form(t)
            hw, lo, hi = beam * .5 + 620., r - depth * .5 - 560. * reach, WRIST[0] - 1300.
            w, d = 470., 720.
            for q in (-1, 1):
                m = Member(er * hi + et * q * hw + NAD * z, er * lo + et * q * hw + NAD * z, et * q)
                prism(s, m, box(0, 0, d, w, 60.), 0., m.L + w * .5, P['hull2'], {'*': lambda p: bank(s, p, rng, 900., (14, 40), 26., 'hull2', bed='dark', wells=.14)})
                for x in np.arange(500, m.L - 300, 900.): prism(s, m, box(0, 0, d + 70, w + 70, 70.), x, x + 110, P['graphite'])
                prism(s, m, box(0, 0, d * 1.7, w * 1.9, 90.), -240., 420., P['hull2'], {'*': lambda p: bank(s, p, rng, 500., (14, 40), 26., 'hull2', wells=.2)})
                # Trolley with its cab and tool head, part way down each leg.
                x = m.L * rng.uniform(.35, .7)
                prism(s, m, box(0, -w * 1.1, d * .9, w * 1.3, 50.), x, x + 520, P['pale'])
                prism(s, m, box(0, -w * 1.9, d * .4, w * .7, 30.), x + 120, x + 400, P['graphite'])
                s.slab(Frame(m.at(0, -w * 1.76, x + 260), m.e, np.cross(-m.n, m.e)), -120, -90, 120, 90, 0, 30, LIT)
                for h in (.16, .84):
                    for v in (-1, 1): flood(s, m.at(v * d * .56, -w * .7, m.L * h), er * r + NAD * (z + v * 1500), .9, 2800., LIT if h < .5 else COLD)
            m = Member(er * lo + et * -(hw + w * .5) + NAD * z, er * lo + et * (hw + w * .5) + NAD * z, -er)
            prism(s, m, box(0, 0, d * 1.05, w * 1.1, 60.), 0., m.L, P['hull2'], {'*': lambda p: bank(s, p, rng, 900., (14, 40), 26., 'hull2', bed='dark', wells=.14)})
            for x in (.09, .86): prism(s, m, box(0, 0, d * 1.12, w * 1.2, 60.), m.L * x, m.L * x + 300, P['rust'])
            for x in (.2, .56): prism(s, m, box(0, w * .2, d * 1.7, w * 1.9, 60.), m.L * x, m.L * x + 640, P['hull2'], {'*': lambda p: bank(s, p, rng, 500., (14, 40), 26., 'hull2', wells=.2)})
            lamps(s, m.at(0, w * .56, np.array([120., m.L - 120.])), 40., FIRE, -er)
    return s
