"""Harbour keeps: three docks under the long sides of the crown.

Authored in the berth frame: origin at the centre of the portal on the outer
door plane, +Z outbound, +Y up, metres. The keep behind is six kilometres of
tiered wall. Two piers stand out of it and make a basin; at the head of the
basin is the portal, on a deck that runs out between them.
"""
import math
import numpy as np
from kit import Frame, Patch, Soup, cap, loft, shade, unit
from surfaces import P, skin
from craft import cart, gallery, launch, rail, stand
import works
from works import (COLD, FIRE, GLASS, LIT, OFFICE, Member, bank, block, box, facing, fine, flood, frame, house, lamps, louvres, machines, mains, plaque, plate,
                   prism, storeys, tile, well)

UP = np.array([0., 1., 0.])
OUT = np.array([0., 0., 1.])
LEFT, RIGHT, LOW, HIGH, BACK = -3210., 2790., -816., 1084., -1510.
WALL = 90.      # face of the keep either side of the basin
DECK = -16.


def shrink(poly, d):
    """Convex outline moved in by d (out when negative)."""
    q = np.asarray(poly, 'd')
    area = .5 * np.sum(q[:, 0] * np.roll(q[:, 1], -1) - q[:, 1] * np.roll(q[:, 0], -1))
    if area < 0: q = q[::-1]
    e = unit(np.roll(q, -1, 0) - q)
    n = np.stack([-e[:, 1], e[:, 0]], 1)
    out = []
    for i in range(len(q)):
        a, b = n[i - 1], n[i]
        k = a + b
        out.append(q[i] + k * d / max(.2, (k @ k) * .5))
    return np.array(out)


def slot(s, p, x0, y0, x1, y1, deep, rng, lit=True, shelf=60.):
    """Working dock let into a wall: jambs, a lined throat, a shutter at the
    back and a shelf in front."""
    w, h = x1 - x0, y1 - y0
    t = min(w, h) * .13
    frame(s, p, x0, y0, x1, y1, t, 0, 16, P['pale'])
    frame(s, p, x0 + t * .55, y0 + t * .55, x1 - t * .55, y1 - t * .55, t * .5, 0, 28, P['hull2'])
    a0, a1, b0, b1 = x0 + t, x1 - t, y0 + t, y1 - t
    c = [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]
    for i in range(4):
        (xa, ya), (xb, yb) = c[i], c[(i + 1) % 4]
        s.add(np.array([p.at(xa, ya, 0), p.at(xb, yb, 0), p.at(xb, yb, -deep), p.at(xa, ya, -deep)])[None], P['dark'])
    s.rect(p, a0, b0, a1, b1, -deep, P['graphite'])
    g = fine(s)
    # Throat ribs, shutter leaves, door gear.
    for z in np.arange(-deep * .8, -8, max(22., deep / 6)):
        g.slab(p, a0, b0, a0 + t * .3, b1, z, z + 7, P['hull2'])
        g.slab(p, a1 - t * .3, b0, a1, b1, z, z + 7, P['hull2'])
        g.slab(p, a0, b1 - t * .3, a1, b1, z, z + 7, P['hull2'], bottom=True)
    n = max(5, int((b1 - b0) / 16))
    y = b0 + (b1 - b0) * np.arange(n) / n
    g.slab(p, a0 + t * .3, y + 1, a1 - t * .3, y + (b1 - b0) / n - 1, -deep, -deep + 7, P['hull2'], inset=2.)
    if lit:
        g.rect(p, a0 + t * .5, b1 - t * .62, a1 - t * .5, b1 - t * .42, -deep + 9, COLD if rng.random() < .5 else LIT)
        s.lamp(p.at((a0 + a1) * .5, b1 - t, -deep * .3), -unit(p.v) - unit(p.n) * .5, 1, 1.4, max(w, deep) * 1.3)
    if shelf:
        s.slab(p, x0 - t * .3, y0 - 8, x1 + t * .3, y0 + t * .5, 0, shelf, P['hull2'], inset=0, bottom=True)
        g.slab(p, x0, y0 + t * .5, x1, y0 + t * .5 + 1.2, shelf - 5, shelf - 1, P['hazard'])
        for x in np.arange(x0 + 20, x1, 70.): g.slab(p, x - 5, y0 - 34, x + 5, y0 - 8, 0, shelf * .8, P['hull'], inset=2)


def level(s, p, kind, rng):
    """One tier of a wall. u along it, v up."""
    w, h = p.w, p.h
    if kind == 'armour' or w < 120: bank(s, p, rng, 330., (8, 26), 9., ('hull', 'hull', 'pale')[int(rng.integers(3))], wells=.12, vents=.08, lit=.06, alt=.14)
    elif kind == 'dark': bank(s, p, rng, 260., (8, 30), 9., 'dark', bed='gap', wells=.4, vents=.25)
    elif kind == 'rooms':
        x = 0.
        while x < w - 30:
            n = min(rng.uniform(170, 520), w - x)
            if n < 80 or rng.random() < .22: bank(s, tile(p, x, 0, x + n, h), rng, 260., (8, 22), 8., 'hull2', wells=.2)
            else: storeys(s, p, x + 3, 0, x + n - 3, h, rng.uniform(12, 26), rng, P[('hull', 'pale', 'hull2')[int(rng.integers(3))]], rng.random() < .72, 21.)
            x += n
    elif kind == 'docks':
        s.rect(p, 0, 0, w, h, 0, P['gap'])
        x = 0.
        while x < w - 60:
            n = min(rng.choice((260., 340., 430., 560.)), w - x)
            g = tile(p, x, 0, x + n, h)
            if n > 220 and rng.random() < .62 and h > 110:
                bank(s, tile(p, x, 0, x + n, h * .10), rng, 200., (4, 10), 5., 'hull2')
                bank(s, tile(p, x, h * .84, x + n, h), rng, 200., (4, 12), 5., 'hull')
                # The slot replaces the wall behind it, so frame it to the edges.
                a, b = n * rng.uniform(.06, .14), n * rng.uniform(.86, .94)
                plate(s, p, x, h * .10, x + a, h * .84, 0, 14, P['hull'])
                plate(s, p, x + b, h * .10, x + n, h * .84, 0, 14, P['hull'])
                slot(s, p, x + a, h * .10, x + b, h * .84, 40. + rng.uniform(40, 110), rng, rng.random() < .75, rng.uniform(40, 90))
            else: bank(s, g, rng, 240., (8, 26), 8., ('hull', 'hull2')[int(rng.integers(2))], wells=.3, vents=.15)
            x += n


def stack(s, poly, y0, y1, plan, rng, open_sides=(), cap_top=True):
    """Tiers one on another over a convex footprint in (x, z)."""
    y = y0
    k = 0
    total = sum(p[1] for p in plan)
    for kind, h, inset in plan:
        h *= (y1 - y0) / total
        q = shrink(poly, inset)
        rings = np.array([[(x, yy, z) for x, z in q] for yy in (y, y + h)])
        def draw(p, i, j):
            n = p.n
            if any(n @ np.asarray(o) > .9 for o in open_sides): return
            level(s, p, kind, rng)
        loft(s, rings, draw)
        for yy, way in ((y, -1), (y + h, 1)):
            # Ledges only where the next tier is smaller.
            edge = k + way
            if 0 <= edge < len(plan) and plan[edge][2] <= inset: continue
            if way > 0 and edge >= len(plan) and not cap_top: continue
            facing(s, rings[0] if way < 0 else rings[1], UP * way, P['hull2'], 300.)
        y += h
        k += 1


def keep(seed, berth):
    s = Soup('Keep', seed)
    rng = s.rng
    side = (np.array([0, 0, -1.]),)
    works.NEAR = (lambda q: abs(q[0]) < 760 and -330 < q[1] < 520 and -40 < q[2] < 1500) if berth else None
    # The long wall, in three masses of unequal height either side.
    walls = [((LEFT, -2350), LOW + 260, HIGH - 420, WALL - 150), ((-2350, -1480), LOW + 90, HIGH - 90, WALL + 40), ((-1480, -330), LOW, HIGH, WALL),
             ((330, 1350), LOW, HIGH - 130, WALL), ((1350, 2140), LOW + 160, HIGH - 330, WALL + 90), ((2140, RIGHT), LOW + 330, HIGH - 520, WALL - 210)]
    kinds = ('armour', 'rooms', 'docks', 'dark', 'armour', 'docks', 'rooms', 'dark')
    for (x0, x1), lo, hi, z in walls:
        plan, h, i = [], 0., int(rng.integers(8))
        while h < hi - lo - 90:
            kind = kinds[i % 8]
            t = dict(armour=rng.uniform(110, 230), rooms=rng.uniform(70, 150), docks=rng.uniform(150, 230), dark=rng.uniform(36, 80))[kind]
            plan.append((kind, t, 34. if kind == 'dark' else rng.choice((0., 0., 9., -12.))))
            h += t
            i += 1
        stack(s, [(x0, BACK), (x1, BACK), (x1, z), (x0, z)], lo, hi, plan, rng, side)
        f = Frame((x0, hi, z), (1, 0, 0), (0, 0, -1))
        for _ in range(int((x1 - x0) / 260)):
            a = rng.uniform(40, x1 - x0 - 330)
            b = rng.uniform(40, 900)
            house(s, f, a, b, a + rng.uniform(120, 280), b + rng.uniform(120, 260), rng.uniform(60, 210), rng, ('hull', 'hull2', 'pale')[int(rng.integers(3))], mast=rng.random() < .2, floor=24.)
        # Buttress fins, uneven.
        x = x0 + rng.uniform(60, 240)
        while x < x1 - 40:
            w = rng.uniform(16, 38)
            m = Member((x, lo + rng.uniform(0, 200), z), (x, hi - rng.uniform(0, 240), z), OUT)
            prism(s, m, box(0, 20, w, 90, w * .2), 0, m.L, P['hull'], {'*': lambda p: bank(s, p, rng, 260., (2, 7), 4., 'hull', wells=0, vents=0, alt=.05)})
            x += rng.uniform(300, 760)
        # Work lights on outriggers rake the wall: what a pilot finds the
        # harbour by after dark, from the far end of the yard.
        for x in np.arange(x0 + 150, x1 - 60, 430.):
            y, up = (lo + 150 + rng.uniform(0, 120), 1) if rng.random() < .6 else (hi - 160 - rng.uniform(0, 160), -1)
            tip = np.array([x, y, z + 210.])
            s.stick(np.array([x, y - up * 30, z - 4.]), tip, 13., P['hull2'])
            flood(s, tip + (0, up * 10, 0), (x + rng.uniform(-80, 80), y + up * 330, z), 1.55, 900., LIT if rng.random() < .55 else COLD)
    # Piers: splayed towards the mouth, taller to port.
    for q, near, far, x1, z1, lo, hi in ((-1, 300., 640., 1530., 1500., LOW + 130, 800.), (1, 300., 600., 1330., 1120., LOW + 260, 560.)):
        poly = [(q * near, WALL - 90), (q * far, z1 - 160), (q * (far + 190), z1), (q * (x1 - 260), z1), (q * x1, z1 - 420), (q * x1, WALL)]
        plan = [('armour', 150, 60), ('dark', 40, 90), ('docks', 190, 20), ('armour', 110, 0), ('rooms', 96, 14), ('dark', 34, 44), ('armour', 130, -8), ('docks', 170, 8),
                ('rooms', 120, 24), ('dark', 30, 50), ('armour', 90, 30), ('rooms', 90, 70), ('armour', 60, 60)]
        if q > 0: plan = plan[:4] + plan[5:9] + [('dark', 30, 56), ('armour', 100, 40), ('rooms', 70, 90)]
        stack(s, poly, lo, hi, plan, rng, side)
        c = np.mean(poly, axis=0)
        f = Frame((c[0], hi, c[1]), (1, 0, 0), (0, 0, -1))
        house(s, f, -260, -330, 200, 120, 210 if q < 0 else 150, rng, 'pale', mast=True, floor=22.)
        house(s, f, -120, 170, 260, 420, 130, rng, 'hull2', floor=22.)
        # Nose of the pier: a full height lift tower with a lit shaft.
        m = Member((q * (far + 330), lo + 120, z1), (q * (far + 330), hi + 170, z1), OUT)
        prism(s, m, box(0, 50, 190, 150, 30), 0, m.L, P['hull2'], {'*': lambda p: bank(s, p, rng, 260., (6, 18), 7., 'hull2', wells=.2, vents=.2)})
        g = Frame(m.at(-46, 126, 0), m.e, m.d)
        g = g if g.n @ OUT > 0 else Frame(m.at(46, 126, 0), -m.e, m.d)
        storeys(s, g, 0, 60, 92, m.L - 90, 12, rng, P['pale'], False, 26.)
        if berth:
            # Leading lights of the one open basin, red to port and green to
            # starboard at head and foot.
            g = Frame((q * (far + 330) - q * 78, 0, z1 + 126), (1, 0, 0), (0, 1, 0))
            y = np.arange(lo + 190, hi + 40, 46.)
            fine(s).slab(g, -9, y[0] - 8, 9, y[-1] + 46, 0, 5, P['graphite'], inset=2)
            end = np.array([1., .05, .02, -10.] if q < 0 else [.05, 1., .22, -10.], 'f')
            for i, v in enumerate(y): fine(s).slab(g, -4.4, v, 4.4, v + 38, 5, 7, end if i < 2 or i > len(y) - 3 else COLD, inset=.6)
        for z in np.arange(260., z1 - 260, 300.):
            x = q * np.interp(z, (0, z1 - 160), (near, far))
            for y in ((-330., 190.) if q < 0 else (-250., 250.)):
                flood(s, (x - q * 26, y, z), (x + q * 6, y - 190, z + 30), 1.3, 460., LIT if y > 0 else COLD)
        for y in (lo + 380, lo + 820, hi - 60): flood(s, (q * (far + 180), y, z1 + 60), (q * (far + 240), y - 260, z1 - 20), 1.2, 560.)
        lamps(fine(s), [(q * (far + 330), hi + 178, z1 + 50)], 12., FIRE, UP)
        lamps(fine(s), [(q * (far + 110), y, z1 - 40) for y in np.arange(lo + 200, hi, 230)], 5., COLD, OUT)
    if not berth:
        # The other two harbours are shut: a flight of locks at the head.
        plan = [('armour', 170, 0), ('docks', 230, 0), ('rooms', 110, 10), ('armour', 120, 0), ('docks', 250, -20), ('dark', 50, 30), ('rooms', 130, 0), ('armour', 160, -20), ('docks', 230, 0), ('rooms', 120, 20), ('armour', 140, 30)]
        stack(s, [(-330, BACK), (330, BACK), (330, 0), (-330, 0)], LOW, HIGH, plan, rng, side)
        return s
    head(s, rng)
    return s


def sheathe(s, pts, z1, t, tone, rng):
    """Face of one side of a hood frame: long sheets with a stepped edge,
    mitred at the corners, a gutter along the opening and a main outside."""
    a, b, c, d = pts + OUT * (z1 + .02)
    p = Patch(a, b, c, d) if np.cross(b - a, d - a) @ OUT > 0 else Patch(b, a, d, c)
    g = fine(s)
    coat = P[tone]
    L = p.w
    g.slab(p, .3, t * .035, L - .3, t * .13, 0, 1.9, shade(coat, .62), inset=.35)
    g.rect(p, .3, t * .15, L - .3, t * .185, .06, P['gap'])
    x = 0.
    while x < L - 1:
        w = rng.uniform(22, 41)
        if L - x - w < 15: w = L - x
        x0, x1 = x + .28, x + w - .28
        s.slab(p, x0, t * .20, x1, t * .80, 0, 1.15, shade(coat, 1.12 * rng.uniform(.95, 1.05)), inset=.8)
        if t > 12 and x1 - x0 > 12:
            # A second lift on part of the sheet; louvres or a cover beside it.
            k = x0 + (x1 - x0) * rng.uniform(.52, .68)
            e0, e1 = (x0 + 1.6, k - .6) if rng.random() < .5 else (x0 + x1 - k + .6, x1 - 1.6)
            g.slab(p, e0, t * .30, e1, t * .70, 1.15, 1.75, shade(coat, 1.05), inset=.4)
            r0, r1 = (k + .5, x1 - 2.) if e0 < x0 + 2 else (x0 + 2., x0 + x1 - k - .5)
            if r1 - r0 > 5:
                g.rect(p, r0, t * .33, r1, t * .67, 1.19, P['gap'])
                y = t * (.345 + .32 * np.arange(6) / 6)
                g.slab(p, r0 + .3, y, r1 - .3, y + t * .032, 1.19, 1.62, shade(coat, .7), inset=.08)
        g.slab(p, x0 + .6, t * .83, x0 + 2.8, t * .97, 0, 1.3, P['graphite'], inset=.2)
        x += w
    g.tube(p.at(.4, t * .90, .75), p.at(L - .4, t * .90, .75), .42, P['rail'], seg=8, caps=False)


def boathouse(s, f, x0, x1, at, rng, wide=68., high=25.):
    """Street level of the wall beside the hood: the door the launches use,
    offices over it."""
    g = fine(s)
    end = at + wide
    for a, b in ((x0, at), (end, x1)):
        if b - a > 4: bank(s, tile(f, a, 0, b, 34), rng, 62., (1., 3.), 1.6, 'hull2', wells=.12, vents=.2, alt=.2)
    s.rect(f, at, 0, end, 34, 0, P['graphite'])
    for a, b, h in ((at, at + 4, high), (end - 4, end, high)): plate(s, f, a, 0, b, h, 0, 5.2, P['pale'], 1.1)
    plate(s, f, at, high, end, high + 5.5, 0, 5.2, P['pale'], 1.1)
    plate(s, f, at + 9, high + 6.4, end - 9, 33.4, 0, 2.2, P['hull'], .6)
    n = 6
    y = high * np.arange(n) / n
    s.slab(f, at + 4, y + .12, end - 4, y + high / n - .12, .4, 1.6, P['hull'], inset=.45)
    g.slab(f, at + 7 + 9.2 * np.arange(6), high * 4 / n + 1.2, at + 14 + 9.2 * np.arange(6), high * 5 / n - 1.2, 1.6, 1.7, OFFICE, inset=.1)
    g.slab(f, at + 4, 0, end - 4, 1., 1.6, 2., P['hazard'], inset=.1)
    g.slab(f, at + 8, high - .9, end - 8, high - .3, 2.2, 4.4, COLD, bottom=True)
    for x in np.linspace(at + 14, end - 14, 3): s.lamp(f.at(x, high - 1.6, 5.), -f.v + f.n * .75, 1, 1.1, 66)
    for x in (at + 2, end - 2): g.slab(f, x - .5, 9, x + .5, 10.4, 5.2, 5.6, FIRE, inset=.12)
    storeys(s, f, x0, 35, x1, 63, 9, rng, P['hull'], True, 11.)


def head(s, rng):
    """Head of the basin: the wall round the portal, the hood, the bridge."""
    side = (np.array([0, 0, -1.]), np.array([1., 0, 0]), np.array([-1., 0, 0]))
    f = Frame((-330, DECK, 0), (1, 0, 0), (0, 1, 0))
    # Wall either side of the hood, up to the bridge.
    for x0, x1 in ((0, 200), (460, 660)):
        boathouse(s, f, x0, x1, 122. if x0 < 300 else 470., rng)
        bank(s, tile(f, x0, 64, x1, 118), rng, 150., (4, 12), 4., 'hull', wells=.3, vents=.2)
        level(s, tile(f, x0, 118, x1, 214), 'rooms', rng)
    bank(s, tile(f, 200, 118, 460, 214), rng, 150., (4, 14), 4., 'dark', bed='gap', wells=.4, vents=.2)
    for x0, x1 in ((200, 266), (394, 460)): s.rect(f, x0, 0, x1, 118, 0, P['graphite'])
    s.rect(f, 266, 46, 394, 118, 0, P['graphite'])
    s.rect(f, 266, 32, 394, 46, 0, P['graphite'])
    for x0, x1 in ((266, 280), (380, 394)): s.rect(f, x0, 0, x1, 32, 0, P['graphite'])
    # Hood: frames that step back to the door like the leaves of a shutter.
    for i, (w, h, z0, z1, t, tone) in enumerate(((66, 31, 0, 20, 13, 'hull2'), (79, 43, 0, 36, 15, 'pale'), (94, 57, 0, 50, 13, 'graphite'), (107, 69, 0, 66, 21, 'hull'))):
        c = h * .52
        outline = [(w, DECK - 2), (w, h - c), (w - c, h), (c - w, h), (-w, h - c), (-w, DECK - 2)]
        outer = [(w + t, DECK - 2), (w + t, h - c + t * .42), (w - c + t * .42, h + t), (c - w - t * .42, h + t), (-w - t, h - c + t * .42), (-w - t, DECK - 2)]
        for k in range(5):
            a, b, c1, d = outline[k], outline[k + 1], outer[k + 1], outer[k]
            pts = np.array([(*a, 0), (*b, 0), (*c1, 0), (*d, 0)], 'd')
            s.add((pts + OUT * z1)[::-1][None] if np.cross(pts[1] - pts[0], pts[2] - pts[1]) @ OUT < 0 else (pts + OUT * z1)[None], P[tone])
            for (p0, p1), way in (((pts[0], pts[1]), 1), ((pts[3], pts[2]), -1)):
                q = np.array([p0 + OUT * z0, p1 + OUT * z0, p1 + OUT * z1, p0 + OUT * z1])
                n = np.cross(q[1] - q[0], q[2] - q[1])
                want = (np.array([0, 10., 0]) - (p0 + p1) * .5) * way
                s.add((q if n @ want > 0 else q[::-1])[None], shade(P[tone], .8 if way > 0 else 1.))
            # Inner reveal carries a line of guidance light on alternate frames.
            u = unit(pts[1] - pts[0])
            L = np.linalg.norm(pts[1] - pts[0])
            n = unit(np.cross(u, OUT))
            n = n if n @ (np.array([0, 10., 0]) - (pts[0] + pts[1]) * .5) > 0 else -n
            g = Frame(pts[0] + OUT * (z1 - 7) + n * .05, u, np.cross(n, u))
            if i % 2:
                x = 3. + (L - 6.) * np.arange(max(1, round(L / 19.))) / max(1, round(L / 19.))
                w1 = (L - 6.) / len(x) - .7
                fine(s).slab(g, 2.4, -1.5, L - 2.4, 1.5, 0, .7, P['graphite'], inset=.3)
                fine(s).rect(g, x, -.5, x + w1, .5, .74, COLD)
                for q in x: s.lamp(g.at(q + w1 * .5, 0, 1.6), n + OUT * .35, 1, .55, 58)
            sheathe(s, pts, z1, t, tone, rng)
        s.lamp((0, h - 6, z1 + 8), (0, -1, .1), 1, 1.1, 190)
    # Board over the hood.
    b = Frame((-92, 98, 66), (1, 0, 0), (0, 1, 0))
    s.slab(b, 0, 0, 184, 58, -66, 0, P['dark'], inset=3, bottom=True)
    s.slab(b, 5, 5, 179, 53, 0, 1.4, P['graphite'], inset=1)
    plaque(s, b.moved(0, 0, 1.4), 62, 29, 32, 2, rim=.08)
    plaque(s, b.moved(0, 0, 1.4), 140, 29, 27, 0, rim=.08)
    for x in (18, 60, 124, 166):
        fine(s).stick(b.at(x, 56, 0), b.at(x, 64, 13), 1.4, P['rail'])
        fine(s).slab(Frame(b.at(x - 5, 62, 13), (1, 0, 0), (0, 0, 1)), 0, 0, 10, 4, -2, 0, P['dark'], bottom=True)
        s.lamp(b.at(x, 63, 15), (0, -1, -.6), 1, 1.6, 90)
    # The hood lights the shelf in front of it; the bridge lights the hood.
    for q in (-1, 1):
        flood(s, (q * 94, 72, 68), (q * 22, DECK, 150), 1.5, 250.)
        flood(s, (q * 121, 40, 68), (q * 165, DECK, 130), 1.3, 210., LIT)
        flood(s, (q * 150, 196, 128), (q * 92, 44, 66), 1.5, 330.)
        flood(s, (q * 62, 196, 128), (q * 18, 84, 66), 1.2, 280.)
    # Harbour control bridges the basin above it.
    m = Member((-420, 262, 40), (420, 262, 40), OUT)
    sec = [(-64, -150), (-20, 130), (40, 150), (84, 96), (84, -150)]
    def face(p):
        if p.n @ OUT > .8: storeys(s, p if abs(p.u[0]) > .5 else p.turned(), 6, 4, 834, min(p.w, p.h) - 4, 14, rng, P['pale'], True, 19.)
        else: bank(s, p if abs(p.u[0]) > .5 else p.turned(), rng, 200., (5, 16), 5., 'hull' if p.n[1] > 0 else 'dark', wells=.3, vents=.15)
    prism(s, m, sec, 0, 840, P['hull'], {'*': face})
    # Two storeys of flag deck, off centre.
    d = Frame((-190, 336, 150), (1, 0, 0), (0, 0, -1))
    house(s, d, 0, 0, 300, 150, 92, rng, 'pale', mast=True, floor=18.)
    house(s, d, 330, 30, 470, 170, 56, rng, 'hull2', floor=18.)
    # Wall above, stepping forward again to the brow of the keep.
    plan = [('rooms', 96, 0), ('dark', 34, 30), ('armour', 130, -30), ('rooms', 110, -14), ('docks', 190, -46), ('armour', 90, -60), ('rooms', 70, -40)]
    stack(s, [(-330, BACK), (330, BACK), (330, 40), (-330, 40)], 346, HIGH + 70, plan, rng, side)
    # Below the deck.
    plan = [('dark', 90, 40), ('docks', 200, 10), ('rooms', 100, 0), ('armour', 130, -10), ('docks', 190, 0), ('dark', 50, 24)]
    stack(s, [(-330, BACK), (330, BACK), (330, 150), (-330, 150)], LOW, DECK - 34, plan, rng, side, cap_top=False)
    forecourt(s, rng)


def forecourt(s, rng):
    """Landing shelf at the portal's own level, then a broad stage below it
    running out between the piers."""
    g = fine(s)
    # Shelf: a deep slab with worked edges. Its top is finished in berth.py.
    s.slab(Frame((-300, DECK, 0), (1, 0, 0), (0, 0, 1)), 0, 0, 600, 210, 0, 34, P['hull2'], top=False)
    s.slab(Frame((-300, DECK - .01, 210), (1, 0, 0), (0, 0, -1)), 0, 0, 90, 210, -1, 0, P['hull2'])
    s.slab(Frame((210, DECK - .01, 210), (1, 0, 0), (0, 0, -1)), 0, 0, 90, 210, -1, 0, P['hull2'])
    front = Frame((-300, DECK - 34, 210), (1, 0, 0), (0, 1, 0))
    storeys(s, front, 0, 3, 600, 30, 7, rng, P['hull'], True, 13.)
    for q in (-1, 1):
        f = Frame((q * 255 - 43, DECK, 206), (1, 0, 0), (0, 0, -1))
        house(s, f, 14, 20, 72, 96, 34, rng, 'pale', floor=11.)
        house(s, f, 14, 108, 70, 188, 24, rng, 'hull2', floor=12.)
    # Stands either side of the lane, clear of the wing tips of a departure.
    deck = lambda x, z: np.array([x, DECK + .32, z])
    for q, z, turn, L, tone, trim in ((-1, 122., .42, 34., 'white', 'rust'), (1, 104., -.30, 31., 'pale', 'bronze'), (1, 168., -.30, 25., 'white', 'graphite')):
        way = unit(np.array([-q * math.cos(turn), 0, math.sin(turn) * (1 if q < 0 else -1)]))
        o = deck(q * (156. if L > 33 else 158.), z)
        k = L / 34.
        stand(s, Frame(o, np.cross(way, UP), way), rng, (13. * k, 21. * k))
        launch(s, Member(o + UP * .36, o + UP * .36 + way, UP), L, tone, trim)
        # Lead-in line from the lane, and the hose trench it crosses.
        lead = o + way * (21. * k + 3)
        n = max(1, int((lead[0] * q - 62) / 7.))
        for i in range(n):
            a = lead + (np.array([q * 60., DECK + .32, lead[2] + way[2] * 12]) - lead) * (i + .1) / n
            b = lead + (np.array([q * 60., DECK + .32, lead[2] + way[2] * 12]) - lead) * (i + .72) / n
            u = unit(b - a)
            g.rect(Frame(a, u, np.cross(UP, u)), 0, -.22, np.linalg.norm(b - a), .22, .03, P['yellow'])
    for q in (-1, 1):
        f = Frame((q * 101. - .9, DECK + .3, 200.), (1, 0, 0), (0, 0, -1))
        g.slab(f, 0, 0, 1.8, 126, 0, .1, P['graphite'], inset=.05)
        y = np.arange(.4, 125., 3.)
        g.slab(f, .2, y, 1.6, y + 2.7, .1, .18, P['steel'], inset=.05)
        for z in (84., 116., 148., 180.):
            g.slab(Frame((q * 101. - 1.6, DECK + .3, z), (1, 0, 0), (0, 0, -1)), 0, 0, 3.2, 2.2, 0, .9, P['hull2'], inset=.2)
            g.slab(Frame((q * 101. - .9, DECK + 1.2, z - .5), (1, 0, 0), (0, 0, -1)), 0, 0, 1.8, 1.2, 0, .1, P['yellow'], inset=.05)
        x = np.arange(64., 205., 12.)
        for z in np.arange(76., 204., 16.):
            keep = np.abs(x - 101.) > 5
            g.slab(Frame((0, DECK + .32, z), (1, 0, 0), (0, 0, -1)), q * x[keep] - .3, -.3, q * x[keep] + .3, .3, 0, .05, P['steel'], inset=.06)
    for q, z in ((-1, 74.), (-1, 80.), (-1, 86.), (1, 192.), (1, 198.)):
        o = deck(q * (196. if q < 0 else 118.), z)
        cart(s, Member(o, o + np.array([-q, 0, 0]), UP), rng)
    for q in (-1, 1):
        gallery(s, (q * 127., DECK + 37, 17.), (q * 262., DECK + 37, 17.), UP)
        rail(s, (q * 62, DECK, 208.6), (q * 298, DECK, 208.6), UP)
        for z in (62., 196.):
            foot = np.array([q * 208., DECK, z])
            g.slab(Frame(foot, (0, 0, 1), (1, 0, 0)), -1.3, -1.3, 1.3, 1.3, 0, 1.5, P['graphite'], inset=.4)
            g.tube(foot, foot + UP * 27, .55, P['pale'], seg=8, r1=.3)
            g.stick(foot + UP * 26.6, foot + (-q * 3.4, 27.2, 0), .5, P['pale'])
            flood(s, foot + (-q * 3.4, 26.4, 0), (q * 150, DECK, z * .55 + 62), 1.2, 150., LIT)
    # Stage.
    top = [(-300, 210), (300, 210), (470, 700), (330, 860), (-330, 860), (-470, 700)]
    y0, fall = DECK - 34, .055
    lift = lambda x, z: y0 - (z - 210) * fall
    pts = np.array([(x, lift(x, z), z) for x, z in top])
    if np.cross(pts[1] - pts[0], pts[2] - pts[1]) @ UP < 0: pts = pts[::-1]
    s.add(pts[None], P['dark'])
    o = np.array([0, y0, 210.])
    f = Frame(o, (1, 0, 0), unit(np.array([0, fall, -1.])))
    L = 640.
    # Lane: two bands of deck plate, edge lights, a seam down the middle.
    for a, b in ((-78, -4), (4, 78)):
        skin(s, f.moved(a, -L), b - a, L - 4, P['hull2'], module=31, gap=.5, lift=(.5, .8), fittings=0, rng=rng, alt=P['dark'], alt_rate=.22)
    y = -np.arange(24., L - 10, 24.)
    for q in (-1, 1):
        g.slab(f, q * 86 - 3, -L, q * 86 + 3, -4, 0, 2.6, P['hull'], inset=.8)
        g.slab(f, q * 86 - 1.2, y - 4, q * 86 + 1.2, y + 4, 2.6, 3.2, COLD)
    g.slab(f, -1.4, y - 7, 1.4, y + 7, .3, 1., LIT)
    # Work yards either side: sunk plant, tenders on their pads, sheds.
    for q in (-1, 1):
        for i, (y1, y2, wide) in enumerate(((-20, -170, 200), (-185, -360, 270), (-375, -500, 330), (-515, -640, 300))):
            x0, x1 = sorted((q * 100, q * wide))
            if i % 2 == (q > 0): well(s, tile(f, x0, y2, x1, y1), 0, 0, x1 - x0, y1 - y2, 12, rng, P['hull'], P['gap'], .16)
            else:
                plate(s, f, x0, y2, x1, y1, 0, 5, P['hull'], 1.4)
                k = Frame(f.at((x0 + x1) * .5, (y1 + y2) * .5, 5), f.u, f.v)
                house(s, k, -(x1 - x0) * .42, -52, -(x1 - x0) * .05, 48, rng.uniform(11, 20), rng, 'hull2', floor=11.)
                o = k.at((x1 - x0) * .2, 0, 0)
                launch(s, Member(o, o + k.v * rng.choice((-1, 1)), k.n), rng.uniform(58, 76), ('pale', 'white', 'hull')[int(rng.integers(3))], ('rust', 'bronze', 'graphite')[int(rng.integers(3))])
        for z in np.arange(-40, -L, -100):
            mast = f.at(q * 94, z, 0)
            g.slab(Frame(mast, f.u, f.v), -1.5, -1.5, 1.5, 1.5, 0, 1.6, P['graphite'], inset=.5)
            g.tube(mast, mast + f.n * 19.4, .62, P['pale'], seg=8, r1=.34)
            head_ = Frame(mast + f.n * 19.4 - f.u * q * 1.4, f.u, f.v)
            g.slab(head_, -2.6, -.8, 2.6, .8, 0, .7, P['graphite'], bottom=True, inset=.25)
            g.rect(Frame(head_.at(0, 0, -.03), f.u, -f.v), -2.2, -.55, 2.2, .55, 0, COLD)
            s.lamp(mast + f.n * 19, -f.n - f.u * q * .8, 1, 1.5, 120)
    # Skirt and the structure that carries the stage.
    low = np.array([(x * .82, LOW * .52, 90 + (z - 90) * .74) for x, z in top])
    hi = np.array([(x, lift(x, z) - 1, z) for x, z in top])
    mid = hi - UP * 46
    loft(s, np.array([mid, hi]), lambda p, i, j: storeys(s, p, 0, 0, p.w, p.h, 8, rng, P['hull'], True, 17.) if p.n[2] > -.3 else None)
    loft(s, np.array([low, mid]), lambda p, i, j: bank(s, p, rng, 260., (8, 26), 8., 'hull2', wells=.25, vents=.2) if p.n[2] > -.3 else None)
    cap(s, low, P['graphite'], -UP)
    g.slab(f, -300, -L - 6, 300, -L - 1, -3, 3, P['hazard'])
    lamps(g, [(x, lift(x, 860) + 4, 858) for x in (-300, -160, 160, 300)], 3., FIRE, UP)


def harbours(origin, i):
    """One of the three in station coordinates; the first holds berth D04."""
    k = keep((29, 31, 37)[i], i == 0)
    a = i * 2 * math.pi / 3
    c, n = math.cos(a), math.sin(a)
    turn = np.array([[c, -n, 0.], [n, c, 0.], [0., 0., 1.]])
    at = turn @ np.asarray(origin, 'd')
    t = k.placed(turn, at)
    t.detail = fine(k).placed(turn, at)
    t.detail.detail = t.detail
    t.name = 'Keep%d' % i
    return t
