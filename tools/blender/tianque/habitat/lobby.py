"""The lobby before the lift, and at its end the great window with a seat, a plant and
the machine that has hot water. Nothing else: what is worth looking at is outside.
Also the skin of the ring round both windows, as far as one can see from within."""
import cabin
import drape
import hall
from hall import COOL_WHITE, IRON_, JOINT
from joinery import *

H, A = LOBBY_H, LOBBY_HALF
Y1 = 2.42                                  # upper edge of the wall sheets


def build(k):
    k.group = 'Hall'
    floor(k)
    front(k)
    sides(k)
    window(k)
    ceiling(k)
    seat(k)
    plant(k, 2.06, 5.88)
    urn(k)
    k.group = 'Outside'
    outside(k)


def floor(k):
    with k.level(0):
        for (x0, w0, x1, w1), col in (((-A, 0, A, .27), FLOOR_DARK), ((-A, .282, A, 3.10), FLOOR), ((-A, 3.112, A, OUTER + .06), FLOOR_DARK)):
            for p, q in hall.cells(x0, x1, [0], 2.8):
                k.new()
                k.sheet(rect(p, w0, q, w1), 0, 'floor', col)
        for w in (.270, 3.10):
            k.sheet(rect(-A, w, A, w + .012), .0004, 'alloy', GUN)
        # a carpet let into the floor where one stands and looks
        k.plate(rect(-A + .42, 3.52, A - .42, OUTER - .30), .0035, .0035, 'carpet', (.090, .100, .108), .002, steps=1)
        frame = rect(-A + .42, 3.52, A - .42, OUTER - .30)
        k.sheet(offset(frame, -.010), .0024, 'alloy', GUN, [frame])


def front(k):
    """The wall of the lift. The door itself is landing.py."""
    with k.behind(0):
        t = .150                                             # half of the portal's breadth stands beside the opening
        x = DOOR_HALF + t
        for s in (-1, 1):
            a, b = sorted((s * x, s * (A - .02)))
            k_ = hall.cells(a, b, [], 1.0)
            hall.wall_sheets(k, k_, hall.DADO, hall.RAIL, ASH)
            hall.wall_sheets(k, k_, hall.RAIL + .03, Y1, FROST)
            hall.skirt(k, a, b)
            k.box((a, hall.RAIL + .003, -.0195), (b, hall.RAIL + .027, -.019), 'dark', INK, only=['+z'])
        hall.wall_sheets(k, [(-x, 0), (0, x)], DOOR_HEAD + t, Y1, FROST)
        k.sheet(rect(-A, 0, A, H), -.021, 'dark', INK, [rect(-DOOR_HALF - .10, 0, DOOR_HALF + .10, DOOR_HEAD + .10)])
        crown(k, -A, A)


def crown(k, a, b):
    """Shadow gap, then a dark band under the ceiling."""
    k.box((a, Y1 + .004, -.02), (b, H, -.0195), 'dark', INK, only=['+z'])
    k.section([(Y1 + .030, -.02), (Y1 + .030, .006), (Y1 + .036, .012), (H - .05, .012), (H - .044, .006), (H - .044, -.02)], a, b, 'dark', GRAPHITE, caps=False)


def sides(k):
    for s in (-1, 1):
        with (k.rightward(A) if s > 0 else k.leftward(-A)):
            q = lambda w0, w1: (-w1, -w0) if s > 0 else (w0, w1)
            a, b = q(2.44, OUTER)
            runs = hall.cells(a, b, [], 1.05)
            urn_ = q(3.36, 4.14)
            if s < 0:
                runs = [(a, urn_[0]), (urn_[1], (urn_[1] + b) / 2), ((urn_[1] + b) / 2, b)]
            hall.wall_sheets(k, runs, hall.DADO, hall.RAIL, ASH)
            # from the elbow up it is cloth: the place is meant to be quiet
            for x0, x1 in runs:
                with k.along('x'):
                    k.plate(offset(rect(x0, hall.RAIL + .03, x1, Y1), JOINT / 2), .006, .026, 'wool', (.135, .150, .160), .006)
            if s < 0:
                hall.wall_sheets(k, [urn_], 2.02, Y1, FROST)
            for x0, x1 in hall.merge(runs):
                hall.skirt(k, x0, x1)
                hall.grip(k, x0 + .10, x1 - .10)
            k.sheet(rect(a, 0, b, H), -.021, 'dark', INK, [rect(urn_[0], 0, urn_[1], 2.02)] if s < 0 else [])
            crown(k, a, b)
            # head over the mouth of the corridor
            c, d = q(0, 2.44)
            hall.wall_sheets(k, hall.cells(c, d, [], 1.3), CORRIDOR_H + .012, H - .045, ASH)
            k.sheet(rect(c, CORRIDOR_H - .02, d, H), -.021, 'dark', INK)
            # the post where wall and corridor meet
            e = q(2.36, 2.47)
            k.slab((e[0], 0, -.06), (e[1], H, .028), 'dark', IRON_, .006, 3, skip=('-y',))


def window(k):
    x0, y0, x1, y1 = LOOK
    hole = rounded(x0, y0, x1, y1, LOOK_R, 12)
    with k.ahead(OUTER):
        # the lining is a frame of its own, cut from one plate and wider than the hole
        outer = rounded(x0 - .17, y0 - .13, x1 + .17, y1 + .13, LOOK_R + .10, 12)
        o = [(-A, 0), (A, 0), (A, H), (-A, H)]
        k.plate(offset(o, .001), -.004, .02, 'panel', FROST, .002, [offset(outer, -.004)])
        cabin.ring(k, outer, [(.0, -.03), (.0, .022), (.004, .030), (.012, .034), (.090, .034), (.098, .030), (.102, .022)], 'dark', IRON_)
        cabin.ring(k, offset(outer, .102), [(0, .022), (.028, -.10), (.030, -.104), (.030, -.160)], 'panel', ASH)
        inner = offset(outer, .132)
        cabin.ring(k, inner, [(0, -.160), (.010, -.160), (.012, -.164), (.012, -.215), (.024, -.228), (.024, -.268)], 'dark', GRAPHITE)
        cabin.ring(k, inner, [(.024, -.268), (.040, -.268), (.043, -.272), (.043, -.300)], 'seal', RUBBER)
        k.sheet(offset(inner, .030), -.298, 'glass', (.02, .028, .03))
        cabin.ring(k, inner, [(.043, -.306), (.043, -.400), (.018, -.420), (.018, -.450)], 'dark', GRAPHITE)
        k.sheet(offset(inner, .030), -.404, 'glass', (.02, .028, .03))
        for i in range(12):
            x = x0 + .25 + (x1 - x0 - .5) * i / 11
            for y, s in ((y0 + .012, 1), (y1 - .012, -1)):
                with k.frame((x, y - s * .002, -.19), (1, 0, 0), (0, 0, -s)):
                    k.screw(0, 0, .0008, .0055)


def ceiling(k):
    """One slow ring of light over the lift; towards the window it stays dark."""
    with k.under(H):
        halo = rounded(-1.32, -2.98, 1.32, -.86, .50, 12)
        core = offset(halo, .072)
        lines = [-A, -1.62, 1.62, A]
        k.plate(rect(-1.62 + .003, -3.30, 1.62 - .003, -.02), 0, .014, 'panel', FROST, .002, [halo])
        k.plate(core, -.004, .02, 'panel', FROST, .002)
        for a, b in ((lines[0], lines[1]), (lines[2], lines[3])):
            for w0, w1 in ((-3.30, -.02), (-OUTER, -3.306)):
                k.plate(offset(rect(a, w0, b, w1), JOINT / 2), 0, .014, 'panel', FROST, .002)
        for a, b in ((-1.62, -.54), (-.54, .54), (.54, 1.62)):
            k.plate(offset(rect(a, -OUTER, b, -3.306), JOINT / 2), 0, .014, 'panel', FROST, .002)
        k.sheet(rect(-A, -OUTER, A, 0), -.016, 'dark', INK, [halo])
        k.band(halo, offset(halo, .010), 0, -.055, 'dark', SLATE)
        with k.lit('Hall.lamps'):
            k.sheet(offset(halo, .010), -.055, 'lamp', tuple(c * .85 for c in COOL_WHITE), [offset(core, .012)])
            for (x, y, sx, sy) in ((0, -.896, 2.0, .05), (0, -2.944, 2.0, .05), (-1.284, -1.92, .05, 1.5), (1.284, -1.92, .05, 1.5)):
                k.lamp((x, y, -.045), (0, 0, 1), COOL_WHITE, 9 * max(sx, sy), sx, sy, 160)
        # small spots over the seat, the plant and the machine
        for x, y, p, aim in ((-2.12, -3.75, 9, (-.10, 0, 1)), (2.02, -5.75, 13, (.02, 0, 1)), (0, -4.55, 5, (0, -.06, 1))):
            k.turned((x, y, 0), [(.048, 0), (.048, .002), (.044, .004), (.036, .002), (.030, -.014), (0, -.014)], 'dark', GRAPHITE, 36, (0, 0, 1))
            with k.lit('Hall.lamps'):
                k.sheet(circle(x, y, .0285, 28), -.0135, 'lamp', tuple(c * .8 for c in DAY))
                k.light('spot', (x, y, .004), aim, DAY, p * 4.2, size=.028, spread=math.radians(52), blend=.75, group='Hall.lamps')


def seat(k):
    """A long seat on one dark foot; two cushions, a walnut ledge between them."""
    u, w0, w1 = .96, 4.56, 5.12
    k.slab((-.62, 0, -(w1 - .16)), (.62, .06, -(w0 + .16)), 'dark', GRAPHITE, .004)
    k.slab((-.50, .05, -(w1 - .20)), (.50, .335, -(w0 + .20)), 'dark', IRON_, .006)
    with k.along('x'):
        sec = [(.335, -w1 + .05), (.352, -w1), (.372, -w1 - .0), (.372, -w0 + .0), (.352, -w0), (.335, -w0 - .05)]
        k.section(sec, -u, u, 'wood', WALNUT)
    p, f, uv, _ = drape.get('seat')
    for x, s in ((-.485, 1), (.485, -1)):
        with k.at(x, .372, -(w0 + w1) / 2):
            k.solid('seat', [(s * a, b, s * c) for a, b, c in p], f, 'leather', (.120, .098, .080), uv)
            keeps_piping(k, .4525, .250, .0855)


def keeps_piping(k, x, z, y):
    import keeps
    keeps.piping(k, x, z, y, .0036)


def plant(k, u, w):
    """A bird of paradise that has done well by the window: old leaves split, two are new."""
    with k.at(u, 0, -w):
        k.rest('plant', .155, 0, 0)
        k.turned((0, 0, 0), [(.0, .012), (.150, .012), (.158, 0), (.165, .004), (.206, .33), (.222, .440), (.222, .452), (.216, .458), (.206, .455), (.196, .40), (0, .40)], 'stone', (.215, .215, .210), 72)
        n = 26
        k.loft([[(r * math.cos(2 * math.pi * i / 40), .402 + .012 * math.sin(i * 1.7 + r * 60) * (r > 0), r * math.sin(2 * math.pi * i / 40)) for i in range(40)][::-1] for r in np.linspace(.0, .197, 10)], 'sand', SOIL, True)
        rnd = k.rng
        for i in range(22):
            turn = i * 2.39996 + .25 * rnd.random()
            age = i / 21                                     # the first are the youngest, in the middle
            tall = 1.18 - .52 * age + .10 * rnd.random()
            lean = .10 + .46 * age ** 1.3 + .06 * rnd.random()
            if math.cos(turn) * u > 0 and math.cos(turn) > .55:   # the wall is near on that side: they have grown away from it
                lean *= .42
            if math.sin(turn) < -.5:
                lean *= .60
            base = np.array([.045 * math.cos(turn), .40, .045 * math.sin(turn)])
            out = np.array([math.cos(turn), 0, math.sin(turn)])
            stem = [base + out * lean * t ** 1.9 + np.array([0, tall * .72 * (t - .13 * t ** 3), 0]) for t in np.linspace(0, 1, 9)]
            col = LEAF_YOUNG if i < 3 else tuple(c * (.85 + .5 * rnd.random()) for c in LEAF)
            r = .0060 - .0012 * age
            k.new()
            k.tube([tuple(p) for p in stem], r, 'leaf', tuple(c * 1.25 for c in col), n=9)
            blade(k, stem[-1], stem[-1] - stem[-2], out, .30 + .15 * rnd.random() - .06 * (i < 3), .085 + .035 * rnd.random(), .35 + .9 * age, col, rnd, split=i > 8 and i % 3 == 0)


def blade(k, at, way, out, long, wide, droop, col, rnd, split=False):
    """A leaf folded along its rib, waved along its edges, bent by its own weight."""
    way = way / np.linalg.norm(way)
    n, m = 18, 5
    side = np.cross(way, (0, 1, 0)); side /= np.linalg.norm(side)
    p, d = np.array(at, float), way
    phase, twist = rnd.random() * 6, (rnd.random() - .5) * .7
    rows = []
    for i in range(n + 1):
        t = i / n
        up = np.cross(side, d); up /= np.linalg.norm(up)
        s2 = side * math.cos(twist * t) + up * math.sin(twist * t)
        u2 = np.cross(s2, d)
        breadth = wide * (math.sin(math.pi * min(1, t * .97 + .03) ** .72) ** .78) * (1 - .10 * t)
        row = []
        for j in range(-m, m + 1):
            q = j / m
            wave = .010 * math.sin(t * 19 + phase + (2 if j > 0 else 0)) * abs(q) ** 2 * math.sin(math.pi * t)
            fold = .34 * abs(q) * breadth
            row.append(tuple(p + s2 * breadth * q + u2 * (fold + wave)))
        rows.append(row)
        d = d + (out * .30 + np.array([0, -1.0, 0])) * droop * .085 * (1 + t)
        d /= np.linalg.norm(d)
        p = p + d * long / n
    rows = np.array(rows)
    k.new()
    pts = rows.reshape(-1, 3)
    w = 2 * m + 1
    faces, uv = [], []
    torn = {(6, 0), (7, 0), (10, 2 * m - 1), (13, 0), (14, 2 * m - 1), (7, 1), (10, 2 * m - 2)} if split else set()
    for i in range(n):
        for j in range(w - 1):
            if (i, j) in torn:
                continue
            faces.append((i * w + j, i * w + j + 1, (i + 1) * w + j + 1, (i + 1) * w + j))
            uv += [(i / n * long, j * .012), (i / n * long, (j + 1) * .012), ((i + 1) / n * long, (j + 1) * .012), ((i + 1) / n * long, j * .012)]
    k.mesh(pts, faces, 'leaf', col, uv)
    k.tube([tuple(r[m] - np.array([0, .0012, 0])) for r in rows[:-2]], .0022, 'leaf', tuple(min(1, c * 2.1) for c in col), n=6)


def urn(k):
    """Hot water, at any hour: a niche with a counter, a tap, a tray, cups upside down on it."""
    w0, w1, deep, top = 3.36, 4.14, .40, 2.02
    with k.leftward(-A):
        a, b = w0, w1
        y0, y1 = .905, 1.965
        frame = rect(a, .0, b, top)
        k.plate(offset(rect(a, hall.DADO, b, top), JOINT / 2), .010, .030, 'panel', FROST, .003, [rounded(a + .045, y0, b - .045, y1, .035, 7), rounded(a + .045, hall.DADO + .035, b - .045, y0 - .055, .010, 5)])
        hall.skirt(k, a, b)
        box = rounded(a + .045, y0, b - .045, y1, .035, 7)
        with k.along('z'):
            k.band(box, box, .008, -deep, 'dark', SLATE)
        k.sheet(box, -deep, 'dark', IRON_)
        # counter of dark stone, running out a little over the front
        k.slab((a + .046, y0 - .006, -deep + .002), (b - .046, y0 + .016, .024), 'stone', (.080, .082, .085), .004, 3)
        # cupboard under it
        door = rounded(a + .045, hall.DADO + .035, b - .045, y0 - .055, .010, 5)
        k.sheet(offset(door, -.002), -.018, 'dark', INK)
        m = (a + b) / 2
        for x0, x1 in ((a + .049, m - .0025), (m + .0025, b - .049)):
            pull = rounded((x0 + x1) / 2 - .05, y0 - .100, (x0 + x1) / 2 + .05, y0 - .078, .0109, 6)
            k.plate(rect(x0, hall.DADO + .039, x1, y0 - .059), .004, .018, 'panel', ASH, .0025, [pull])
            k.finger((x0 + x1) / 2 - .05, y0 - .100, (x0 + x1) / 2 + .05, y0 - .078, .004, .013, INK)
        # the machine: a dark block with a brushed face, a tap that leans out
        c = a + .30
        k.slab((c - .155, y0 + .016, -deep + .03), (c + .155, y0 + .62, -.16), 'dark', GRAPHITE, .012, 4)
        k.plate(rounded(c - .145, y0 + .028, c + .145, y0 + .608, .010, 5), -.1585, .003, 'alloy', ALLOY, .001)
        k.plate(rounded(c - .085, y0 + .47, c + .085, y0 + .575, .008, 5), -.1570, .0015, 'gloss', INK, .0006)
        k.picture(c - .076, y0 + .479, c + .076, y0 + .566, -.1568, page('urn'), gain=.75)
        k.rope([(c, y0 + .36, -.160), (c, y0 + .372, -.095), (c, y0 + .362, -.052), (c, y0 + .325, -.047)], .0110, 'steel', STEEL, 20, .028)
        k.turned((c, y0 + .326, -.047), [(.0135, 0), (.0140, .004), (.0140, .022), (.0118, .024)], 'steel', STEEL, 28, (0, -1, 0))
        k.turned((c, y0 + .36, -.1585), [(.024, 0), (.024, .004), (.017, .006)], 'steel', STEEL, 32, (0, 0, 1))
        k.turned((c + .075, y0 + .36, -.1585), [(.019, 0), (.019, .010), (.017, .012), (0, .012)], 'dark', GRAPHITE, 32, (0, 0, 1))
        k.sheet(circle(c + .075, y0 + .36, .0060, 20), -.1463, 'signal', tuple(v * .8 for v in EMBER))
        # drip tray with real slots
        with k.lying(c, y0 + .016, -.075):
            holes = [slot(-.080, .080, y, .0030, 5) for y in np.linspace(-.048, .048, 9)]
            k.plate(rounded(-.105, -.064, .105, .064, .010, 5), .010, .010, 'steel', GUN, .0016, holes)
            k.sheet(rect(-.10, -.06, .10, .06), .0004, 'void', INK)
        # cups
        for i, (x, z, n) in enumerate(((b - .150, -.115, 3), (b - .150, -.215, 2), (b - .245, -.200, 1))):
            for j in range(n):
                y = y0 + .016 + j * .026
                k.turned((x, y, z), [(.0385, 0), (.0400, .0006), (.0402, .004), (.0345, .078), (.0300, .0835), (.0240, .0835), (.0235, .0815), (0, .0815)], 'ceramic', ((.52, .50, .46), (.52, .50, .46), (.24, .27, .27))[(i + j) % 3], 44)
        with k.lit('Hall.lamps'), k.frame((0, y1 - .001, 0), (1, 0, 0), (0, 0, 1)):
            k.box((a + .08, -.050, -.0002), (b - .08, -.042, .018), 'dark', GRAPHITE)
            k.sheet(rect(a + .09, -.085, b - .09, -.062), .0006, 'lamp', tuple(v * .75 for v in WARM))
            k.lamp((m, -.074, .005), (0, -.18, 1), WARM, 5.2, b - a - .2, .022, 160)
    k.anchor('urn', at=(-A, 1.25, -3.66), look=(1, 0, 0))


def outside(k):
    """Skin of the ring: plates on ribs, an eave over the windows and a ledge under them."""
    face = OUTER + .455
    cab = rounded(*WINDOW[:4], WINDOW_R, 10)
    look = rounded(*LOOK[:4], LOOK_R, 12)
    lo, hi = -.62, 3.34
    with k.frame((0, 0, -face), (-1, 0, 0), (0, 1, 0)):       # seen from space, X = -u
        flip = lambda o: [(-x, y) for x, y in reversed(o)]
        k.plate(rect(-2.86, lo, 2.86, hi), 0, .05, 'hull', (.30, .31, .32), .010, [offset(flip(look), -.02)])
        k.plate(rect(-8.62, lo, -2.90, hi), 0, .05, 'hull', (.30, .31, .32), .010, [offset(flip(cab), .012)])
        for x in (-8.80, -2.88, 2.90):
            k.slab((x - .15, lo - 1.4, -.05), (x + .15, hi + 1.4, .16), 'hull', (.085, .088, .092), .02, 3)
        for y0, y1 in ((lo - 1.4, lo - .05), (hi + .05, hi + 1.4)):
            for a, b in ((-2.66, 2.68), (-8.58, -3.10)):
                k.plate(rect(a, y0, b, y1), .02, .05, 'hull', (.24, .25, .26), .012)
        # eave and ledge
        for a, b in ((-8.60, 2.70),):
            k.section([(hi - .10, 0), (hi - .16, .55), (hi - .13, .60), (hi + .02, .60), (hi + .16, 0)], a, b, 'hull', (.20, .21, .22))
            k.section([(lo + .10, 0), (lo + .02, .80), (lo - .04, .86), (lo - .16, .86), (lo - .30, 0)], a, b, 'hull', (.20, .21, .22))
        for i in range(9):
            x = -8.2 + i * 1.25
            k.slab((x - .05, lo + .06, .02), (x + .05, lo + .16, .62), 'hull', (.075, .078, .082), .008)
            k.slab((x - .035, hi - .20, .02), (x + .035, hi - .10, .46), 'hull', (.075, .078, .082), .008)
        for x in (-8.80, 2.90):
            k.sheet(rect(x - .035, .2, x + .035, .5), .1605, 'signal', tuple(v * .8 for v in ICE))
