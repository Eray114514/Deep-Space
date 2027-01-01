"""What he keeps: the shelves on the right hand wall, the wall for pictures with the low
cupboards under it, and by the door the locker, the pegs, the rack for the helmet, the boots."""
import coat
import drape
from joinery import *

BOARD = .018
ROWS = [(.545, 1.045), (1.063, 1.603)]     # the open places of the shelves
RAILS = (1.985, 1.600, 1.215)              # the wall for pictures
FIRST, PITCH, PRINT = 6.04, .520, (.300, .212)
PEGS = (3.565, 3.855)


def build(k):
    k.group = 'Cabin'
    shelves(k)
    pictures(k)
    cupboards(k)
    pegs(k)
    locker(k)
    boots(k, 3.13, 3.63)
    carpet(k)


# ---------------------------------------------------------------- shelves

def shelves(k):
    """Eight open places between closed cupboards. Each has a felt back, a lit upper edge
    and a low brass rail, and looks finished with nothing in it."""
    front, w0, wall_, w1 = SHELF
    depth = wall_ - front
    with k.rightward(front):                                # X = -w, Z towards the room
        a, b = -w1, -w0
        width = (b - a - BOARD) / 4
        ups = [a + i * width for i in range(5)]
        with k.along('y'):
            for x in ups:
                k.slab((x, .075, -depth), (x + BOARD, 2.345, 0), 'wood', WALNUT, .0016)
        with k.along('x'):
            for y in (.527, 1.045, 1.603):
                k.slab((a + BOARD, y, -depth + .001), (b, y + BOARD, -.002), 'wood', WALNUT, .0016)
        k.box((a, 0, -.045), (b, .076, -.044), 'dark', UMBER, only=['+z'])
        k.box((a, 0, -depth), (a + .001, .076, -.044), 'dark', UMBER); k.box((b - .001, 0, -depth), (b, .076, -.044), 'dark', UMBER)
        for x in ups[:4]:
            for y0, y1, low in ((.078, .523, True), (1.625, 2.341, False)):
                o = rect(x + BOARD / 2 + .002, y0, x + width + BOARD / 2 - .002, y1)
                m = x + width / 2 + BOARD / 2
                py = y1 - .030 if low else y0 + .030
                pull = rounded(m - .050, py - .011, m + .050, py + .011, .0109, 7)
                with k.along('y'):
                    k.plate(o, .019, .018, 'panel', SHELL if low else CHALK, .0018, [pull])
                k.finger(m - .050, py - .011, m + .050, py + .011, .019, .013)
        k.sheet(rect(a + .002, .078, b - .002, .527), -.0005, 'dark', UMBER); k.sheet(rect(a + .002, 1.621, b - .002, 2.344), -.0005, 'dark', UMBER)
        number = 0
        for y0, y1 in ROWS:
            for x in ups[:4]:
                x0, x1 = x + BOARD, x + width
                k.new()
                k.sheet(rect(x0, y0, x1, y1), -depth + .014, 'felt', tuple(c * .80 for c in FELT))
                k.box((x0, y1 - .011, -.018), (x1, y1, -.010), 'wood', WALNUT, only=['+z', '-z', '-y'])
                with k.lit('Cabin.ceiling'), k.frame((0, y1 - .0010, 0), (1, 0, 0), (0, 0, 1)):
                    k.sheet(rect(x0 + .004, -.030, x1 - .004, -.023), 0, 'lamp', tuple(c * .55 for c in WARM))
                    k.lamp(((x0 + x1) / 2, -.0265, .003), (0, -.55, 1), WARM, .42, x1 - x0 - .02, .006, 150)
                k.rope([(x0 + .012, y0 + .034, -.013), (x1 - .012, y0 + .034, -.013)], .0026, 'brass', BRASS, 10)
                for p in (x0 + .040, x1 - .040):
                    k.turned((p, y0, -.013), [(.0060, 0), (.0060, .0012), (.0026, .002), (.0026, .034)], 'brass', BRASS, 14)
                k.anchor('shelf.%d' % number, at=((x0 + x1) / 2, y0, -depth / 2 - .01), size=[round(x1 - x0 - .06, 3), round(y1 - y0 - .06, 3), round(depth - .08, 3)])
                m, z = (x0 + x1) / 2, -depth / 2
                if number == 1:
                    stone(k, m - .07, y0, z)
                if number == 6:
                    jar(k, m + .10, y0, z + .02)
                if number == 3:
                    model(k, m, y0, z)
                number += 1


def noise3(p, seed=0.0):
    s = 0.0
    for a, b, c, w in ((3.1, 1.7, 2.3, .5), (5.3, 6.1, 4.7, .27), (11.0, 9.3, 12.7, .13), (23.1, 19.7, 21.3, .06)):
        s += w * math.sin(p[0] * a + 1.7 * math.sin(p[1] * b + seed)) * math.sin(p[1] * c + 1.3 * math.sin(p[2] * a - seed)) * math.cos(p[2] * b + p[0] * c * .5 + seed * 2)
    return s


def stone(k, x, y, z):
    """A piece of basalt split along one face."""
    n, m, face = 72, 44, np.array([.55, .62, .56])
    k.rest('stone', x, y, z)
    rows = []
    for j in range(m + 1):
        t, row = math.pi * j / m, []
        for i in range(n):
            a = 2 * math.pi * i / n
            d = np.array([math.sin(t) * math.cos(a), -math.cos(t), math.sin(t) * math.sin(a)])
            p = d * (1 + .42 * noise3(d * 1.1, 2.0) + .12 * noise3(d * 4.0, 5.0)) * (.074, .056, .062)
            p = p - face * max(0, p @ face - .036) * .93
            p[1] = max(p[1], -.040)
            row.append(p)
        rows.append(row)
    rows = np.array(rows)
    rows[..., 1] -= rows[..., 1].min()
    k.loft([[(x + q[0], y + q[1], z + q[2]) for q in r[::-1]] for r in rows], 'stone', (.125, .108, .098), True)


def jar(k, x, y, z):
    """Red sand in a glass jar with a cork, a paper band round it."""
    k.rest('jar', x + .02, y, z)
    k.turned((x, y, z), [(.0395, .003), (.0405, .010), (.0405, .046), (.0330, .0490), (.018, .0545), (0, .0560)], 'sand', (.40, .165, .070), 48)
    k.turned((x, y, z), [(0, 0), (.040, 0), (.0435, .004), (.0435, .086), (.040, .096), (.031, .103), (.031, .116), (.0335, .118), (.0335, .122), (.029, .122)], 'glass', (.02, .03, .03), 48)
    k.turned((x, y, z), [(.0282, .106), (.0292, .124), (.0300, .136), (.0285, .139), (0, .139)], 'wood', (.42, .27, .15), 36)
    a0, a1, n = math.radians(35), math.radians(130), 14
    pts = [(x + .0437 * math.cos(a0 + (a1 - a0) * i / n), y + h, z + .0437 * math.sin(a0 + (a1 - a0) * i / n)) for h in (.058, .083) for i in range(n + 1)]
    k.mesh(pts, [(i + 1, i, n + 1 + i, n + 2 + i) for i in range(n)], 'paper', (.56, .50, .40))


def model(k, x, y, z):
    """The first ship he had: a glider of painted wood, one fin glued back on."""
    k.rest('model', x, y, z)
    k.slab((x - .055, y, z - .032), (x + .055, y + .014, z + .032), 'wood', tuple(c * .7 for c in WALNUT), .003)
    k.rope([(x + .006, y + .012, z), (x + .002, y + .060, z), (x - .006, y + .102, z)], .0021, 'brass', BRASS, 12, .02)
    with k.at(x, y + .118, z, ry=math.radians(24), rz=math.radians(9)):
        body = [(-.128, .0010, .0010), (-.124, .0062, .0056), (-.105, .0135, .0120), (-.070, .0195, .0165), (-.020, .0215, .0178), (.040, .0195, .0160), (.090, .0150, .0125), (.118, .0125, .0105), (.121, .0090, .0070)]
        k.loft([[(px, ry * math.sin(a) * (1 if math.sin(a) > 0 else .62), rz * math.cos(a)) for a in np.linspace(2 * math.pi, 0, 33)[:-1]] for px, rz, ry in body], 'plastic', CREAM, True, (True, True))
        k.loft([[(px, ry * 1.006 * math.sin(a), rz * 1.006 * math.cos(a)) for a in np.linspace(math.pi - .35, .35, 16)] for px, rz, ry in ((-.088, .0172, .0146), (-.076, .0188, .0159), (-.060, .0202, .0170), (-.045, .0209, .0175))], 'gloss', INK)
        for s in (1, -1):
            wing = [(-.035, .016), (.085, .016), (.112, .150), (.080, .156)]
            for up, d in ((True, .0016), (False, -.0016)):
                k.mesh([(px, d - .004, s * pz) for px, pz in wing], [(3, 2, 1, 0) if (s > 0) == up else (0, 1, 2, 3)], 'plastic', CREAM)
            rim = [(px, .0016 - .004, s * pz) for px, pz in wing] + [(px, -.0016 - .004, s * pz) for px, pz in wing]
            q = [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)]
            k.mesh(rim, q if s > 0 else [f[::-1] for f in q], 'plastic', tuple(c * .7 for c in CREAM))
            k.mesh([(px, -.0022, s * pz) for px, pz in ((.066, .118), (.1056, .118), (.1088, .134), (.0735, .134))], [(3, 2, 1, 0) if s > 0 else (0, 1, 2, 3)], 'plastic', OCHRE)
            with k.at(0, 0, s * .012, rx=s * math.radians(-24 if s > 0 else -29)):
                pts = [(px, py, dz) for dz in (.0011, -.0011) for px, py in ((.070, .010), (.113, .010), (.130, .052), (.106, .052))]
                k.mesh(pts, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], 'plastic', CREAM if s > 0 else OCHRE)
            k.turned((.112, .002, s * .0062), [(.0040, 0), (.0052, .008), (.0046, .0145), (.0035, .013), (0, .006)], 'alloy', GUN, 18, (1, 0, 0))


# ---------------------------------------------------------------- the wall for pictures

def pictures(k):
    """Three thin rails with sliding clips: twelve places, and a photograph someone left."""
    with k.behind(CABIN[1]):
        z, n = .004, 0
        a, b = -(FIRST + 3 * PITCH + .22), -(FIRST - .22)
        for y in RAILS:
            with k.along('x'):
                k.section([(y - .004, z), (y - .004, z + .0075), (y - .0028, z + .0090), (y + .0028, z + .0090), (y + .004, z + .0075), (y + .004, z)], a, b, 'dark', UMBER)
            for i in range(4):
                x = -(FIRST + i * PITCH)
                for s in (-1, 1):                            # a clip: spring steel folded over the rail, its lip open
                    c = x + s * .085
                    k.section([(y - .020, z + .0098), (y - .0195, z + .0112), (y + .0052, z + .0108), (y + .0066, z + .0090), (y + .0066, z + .0010), (y + .0056, z + .0010), (y + .0056, z + .0086), (y + .0046, z + .0098)], c - .0085, c + .0085, 'dark', (.075, .062, .052))
                k.anchor('photo.%d' % n, at=(x, y - .016 - PRINT[1] / 2, z + .0108), size=list(PRINT))
                n += 1
        old_photo(k, -5.50, 1.470, z)


def old_photo(k, x, y, z):
    """Taped up by whoever had the room before. The tape has yellowed, a corner has let go."""
    w, h = .152, .1064
    u0, v0, u1, v1 = page('photo')
    with k.at(x, y, z, rz=math.radians(-4.2)):
        n, m = 28, 20
        pts, uv = [], []
        for j in range(m + 1):
            for i in range(n + 1):
                a, b = i / n, j / m
                r = max(0, (a + (1 - b)) / 2 - .66) / .34                           # lower right corner stands off
                q = max(0, ((1 - a) + (1 - b)) / 2 - .78) / .22
                bow = .0016 * math.sin(math.pi * b) + .0022 * (1 - b) ** 2
                pts.append(((a - .5) * w - .004 * r * r, (b - .5) * h + .004 * r * r, .0007 + bow + .0150 * r ** 1.8 + .0040 * q ** 1.6))
                uv.append((u0 + (u1 - u0) * a, v1 + (v0 - v1) * b))
        faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(m) for i in range(n)]
        k.solid('photo', pts, faces, 'photo', (.6, .6, .6), [uv[i] for f in faces for i in f])
        k.solid('photo back', [(p[0], p[1], p[2] - .00025) for p in pts], [f[::-1] for f in faces], 'paper', (.55, .50, .40))
        for cx, cy, a, long in ((-w / 2 + .010, h / 2 - .006, 41, .040), (w / 2 - .012, h / 2 - .005, -36, .043)):
            with k.at(cx, cy, .0020, rz=math.radians(a)):
                pts = [(-long / 2 + long * i / 8, d * .0072, .0007 * math.sin(i * .8 + d) - .0012 * abs(i / 4 - 1) ** 3) for d in (-1, 1) for i in range(9)]
                k.solid('tape', pts, [(i, i + 1, 10 + i, 9 + i) for i in range(8)], 'plastic', (.56, .47, .29))
        k.anchor('photo.old', at=(0, 0, .003), size=[w, h])


def cupboards(k):
    """Low cupboards one can sit on: three doors, a walnut top, three cushions, a throw."""
    a, w0, b, w1 = BENCH
    with k.behind(w1):
        x0, x1 = -b, -a
        k.box((x0 + .01, 0, -.05), (x1 - .01, .076, -.049), 'dark', UMBER, only=['+z'])
        k.sheet(rect(x0, .075, x1, .43), -.0215, 'dark', UMBER)
        third = (x1 - x0) / 3
        for i in range(3):
            o = offset(rect(x0 + i * third + (.0 if i else .002), .078, x0 + (i + 1) * third - (.0 if i < 2 else .002), .431), .0018)
            m = x0 + (i + .5) * third
            pull = rounded(m - .070, .386, m + .070, .411, .0124, 7)
            with k.along('x'):
                k.plate(o, 0, .020, 'panel', SHELL, .0018, [pull])
            k.finger(m - .070, .386, m + .070, .411, 0, .015)
        for x, key, s in ((x0, '-x', -1), (x1, '+x', 1)):
            k.box((x - .0005, .078, -(w1 - w0)), (x + .0005, .431, -.0215), 'panel', SHELL, only=[key])
            k.box((x - s * .0105, 0, -(w1 - w0)), (x - s * .0100, .078, -.05), 'dark', UMBER, only=[key])
        with k.along('x'):
            k.slab((x0 - .006, .433, -(w1 - w0)), (x1 + .006, BENCH_TOP, .008), 'wood', WALNUT, .0028, 3)
    for u, w, s in drape.cushion_places():
        with k.at(u, BENCH_TOP, -w):
            cushion(k, drape.CUSHION, 'wool', (.150, .135, .118), s)
    p, f, uv, _ = drape.get('throw')
    # two pale stripes towards either end, and a fringe where the weaver tied it off
    long = drape.THROW['long']
    stripe = lambda v: any(abs(min(v, long - v) - c) < h for c, h in ((.075, .013), (.112, .004)))
    k.solid('throw', p, f, 'wool', [(.42, .36, .27) if stripe(uv[4 * i:4 * i + 4, 1].mean()) else THROW for i in range(len(f))], uv)
    fringe(k, p, f, uv, long)


def cushion(k, shape, fin, col, side=1):
    """A filled cushion on y = 0, with a welt in the seam it really has."""
    p, f, uv, seam = drape.pad(**shape)
    k.solid('cushion', [(side * x, z, -side * y) for x, y, z in p], f, fin, col, uv)
    k.rope([(side * x, z, -side * y) for x, y, z in [*seam, seam[0]]], .0030, 'leather', HIDE, 7)


def fringe(k, p, f, uv, long):
    ends = {}
    for i, q in enumerate(f):
        for c, v in enumerate(q):
            if uv[4 * i + c][1] > long - .0005:
                ends.setdefault(round(float(uv[4 * i + c][0]), 4), []).append(p[v])
    line = np.array([np.mean(ends[u], axis=0) for u in sorted(ends)])
    for i in range(1, len(line) - 1, 2):
        a = line[i]
        s, t = math.sin(i * 1.9) * .005, math.sin(i * 2.7) * .004
        k.rope([tuple(a + (0, .004, 0)), tuple(a + (s * .3, -.014, t * .3)), tuple(a + (s, -.034 - .005 * math.sin(i * 3.1), t))], .0021, 'wool', THROW, 5)


# ---------------------------------------------------------------- by the door

def pegs(k):
    with k.leftward(CABIN[0]):
        a, b, y = 3.395, 4.005, 1.690
        with k.along('x'):
            k.slab((a, y - .045, 0), (b, y + .045, .020), 'wood', WALNUT, .003, 3)
        for x in (3.445, *PEGS, 3.965):
            k.turned((x, y, .020), [(.0135, 0), (.0135, .002), (.0075, .0035), (.0068, .040), (.0085, .046), (.0135, .050), (.0145, .055), (.0130, .060), (0, .061)], 'brass', BRASS, 30, (0, .16, 1))
        # the coat hangs by its loop, the bag by its strap
        with k.at(PEGS[0], y - .012, .004):
            coat.build(k)
            # its hanger: walnut, on a steel hook
            d = coat.HANGER
            k.rope(d, .0070, 'wood', WALNUT, 14, .03)
            k.rope([d[2], (0, d[2][1] + .030, d[2][2]), (.004, .000, .068), (.004, .0190, .052), (0, .0205, .046), (-.004, .012, .040)], .0021, 'steel', STEEL, 10, .012)
        p, f, uv, mark = drape.get('bag')
        with k.at(PEGS[1], y - .010, .004):
            # a small one, and it leans on the sleeve beside it
            lean = lambda x, y: .010 + .060 * max(0, min(1, (-.02 - y) / .28)) + .055 * max(0, min(1, (.10 - side * x) / .20)) * max(0, min(1, (-.10 - y) / .2))
            side = 1 if PEGS[1] > PEGS[0] else -1
            k.solid('bag', [(-q[0] * .80, q[1], -q[2] * .78 + lean(-q[0] * .80, q[1])) for q in p], f, 'canvas', BAG, uv)
            hang = [(-.120, -.300, .066), (-.102, -.210, .056), (-.042, -.045, .046), (0, .0135, .046), (.042, -.045, .046), (.102, -.210, .056), (.120, -.300, .066)]
            strap(k, [(x, y, z + (lean(x, y) if y < -.1 else 0)) for x, y, z in hang])
            for s in (-1, 1):
                z = .066 + lean(s * .120, -.31)
                k.slab((s * .120 - .020, -.322, z - .014), (s * .120 + .020, -.296, z + .014), 'leather', HIDE, .003)
        rack(k, a, b)
    k.anchor('hooks', at=(CABIN[0] + .06, y, -3.70), look=(1, 0, 0))


def strap(k, pts, w=.032, t=.0022):
    """A flat band along a path in the plane of the wall."""
    path = k.path(pts, .08, 8)
    for side in (1, -1):
        rows = []
        for i, p in enumerate(path):
            d = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
            n = np.cross((0, 0, 1), d); n /= np.linalg.norm(n)
            rows.append([tuple(p + np.array([0, 0, side * w / 2 * s]) + n * side * t / 2) for s in (-1, -.5, 0, .5, 1)])
        k.loft(rows, 'canvas', tuple(c * .62 for c in BAG))


def rack(k, a, b):
    """For the helmet: a padded ring of steel on two arms."""
    x, y, z, r = (a + b) / 2, 1.905, .172, .098
    with k.along('x'):
        k.slab((x - .165, y - .030, 0), (x + .165, y + .030, .014), 'dark', UMBER, .003)
    for s in (-1, 1):
        k.rope([(x + s * .075, y, .010), (x + s * .075, y, .055), (x + s * r * .78, y, z - r * .62)], .0062, 'dark', GRAPHITE, 14, .02)
        k.screw(x + s * .135, y, .014, .0055)
    k.rope([(x + r * math.cos(t), y, z + r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 49)], .0062, 'dark', GRAPHITE, 14)
    for q in range(3):
        t0 = math.radians(20 + 120 * q)
        k.rope([(x + r * math.cos(t0 + .7 * i / 9), y, z + r * math.sin(t0 + .7 * i / 9)) for i in range(10)], .0112, 'leather', HIDE, 14)
    k.anchor('helmet', at=(x, y + .010, z), look=(0, 0, 1), radius=r)


def locker(k):
    """A cupboard for what he wears outside. Its door is a part of its own; there is room inside."""
    u0, w0, u1, w1 = LOCKER
    y0, y1, t = .078, 2.215, .018
    x0, x1, z0, z1 = u0, u1 - .024, -w1, -w0
    with k.along('y'):
        for lo, hi, col in (((x0, y0, z0), (x1, y1, z0 + t), SHELL), ((x0, y0, z1 - t), (x1, y1, z1), SHELL), ((x0, y1 - t, z0), (x1, y1, z1), SHELL), ((x0, y0, z0 + t), (x1 - .002, y0 + t, z1 - t), SHELL), ((x0, y0, z0 + t), (x0 + .006, y1, z1 - t), TAUPE)):
            k.slab(lo, hi, 'panel', col, .002)
    k.box((x0, 0, z0 + .02), (x1 - .03, y0, z1), 'dark', UMBER, only=['+x', '-z'])
    k.slab((x0 + .006, 1.830, z0 + t), (x1 - .012, 1.846, z1 - t), 'wood', WALNUT, .002)
    k.rope([(x0 + .20, 1.765, z0 + t), (x0 + .20, 1.765, z1 - t)], .0095, 'steel', STEEL, 16)
    for z in np.linspace(z0 + .11, z1 - .11, 4):                     # hangers waiting for the suit
        k.rope([(x0 + .20, 1.776, z), (x0 + .207, 1.785, z), (x0 + .214, 1.770, z), (x0 + .205, 1.742, z)], .0022, 'steel', STEEL, 8, .006)
        k.rope([(x0 + .045, 1.662, z), (x0 + .20, 1.742, z), (x0 + .36, 1.662, z)], .0050, 'wood', WALNUT, 10, .05)
    k.slab((x0 + .03, 1.846, z0 + .05), (x0 + .32, 1.985, z0 + .36), 'canvas', BAG, .02, 4)
    k.slab((x0 + .04, y0 + t, z0 + .06), (x0 + .36, y0 + t + .16, z1 - .10), 'plastic', UMBER, .012, 4)
    k.slab((x0 + .036, y0 + t + .158, z0 + .056), (x0 + .364, y0 + t + .182, z1 - .096), 'plastic', TAUPE, .008, 3)
    with k.into('LockerDoor'), k.leftward(u1):               # X = w, Z out into the room
        a, b = w0 + .002, w1 - .002
        slots = [slot(b - .245, b - .075, y + i * .020, .0042, 6) for y in (1.93, .26) for i in range(6)]
        pull = rounded(a + .052, 1.02, a + .084, 1.28, .0159, 8)
        with k.along('y'):
            k.plate(rect(a, y0 + .002, b, y1 - .002), 0, .022, 'panel', SHELL, .0022, [pull, *slots], steps=2)
            with k.at(mirror='z'):
                k.plate(rect(a, y0 + .002, b, y1 - .002), .0225, .001, 'panel', TAUPE, .0008, slots, steps=1)
        k.finger(a + .052, 1.02, a + .084, 1.28, 0, .017)
        k.sheet(rect(a + .02, 1.312, a + .116, 1.336), .0004, 'dark', UMBER)
        for y in (.34, 1.15, 1.96):
            k.rope([(b + .0035, y - .035, -.006), (b + .0035, y + .035, -.006)], .0052, 'dark', GUN, 14)


def boots(k, u, w):
    """Two work boots, one a little turned; the leather creased over the toes, laces undone."""
    for i, (du, dw, turn) in enumerate(((0, -.075, 4), (.022, .070, -9))):
        with k.at(u + du, .006, -(w + dw), ry=math.radians(turn)):      # toe along +x
            boot(k, 1 if i else -1)
    with k.level(0):
        k.plate(rounded(u - .185, w - .175, u + .215, w + .165, .02, 6), .006, .006, 'seal', (.035, .034, .033), .0025)


def boot(k, side, high=.235, col=HIDE, sole=UMBER, fin='leather', lace=(.10, .085, .07)):
    """Toe along +x, standing on y = 0."""
    ccw = []
    for a in np.linspace(0, 2 * math.pi, 49)[:-1]:
        c, s = math.cos(a), math.sin(a)
        length = .152 if c > 0 else .118
        breadth = .0485 - .0085 * math.exp(-((c + .15) / .28) ** 2) + (.004 * side * c if s * side > 0 else 0)
        ccw.append((length * abs(c) ** .86 * (1 if c > 0 else -1), breadth * abs(s) ** .80 * (1 if s > 0 else -1)))
    k.rest('boot %.3f' % (high + side * .001), 0, 0, 0)
    with k.lying():
        k.plate(ccw, .012, .012, 'seal', RUBBER, .002, steps=1)
        k.plate(offset(ccw, .002), .024, .012, 'seal', sole, .004, steps=2)
    rows = []                                                # rings that go from the welt up into the shaft
    for j in range(33):
        t = j / 32
        h = .023 + high * t
        fore = max(0, 1 - t / .42) ** .55                   # how much of the foot is still ahead of the shaft
        row = []
        for px, pz in ccw:
            f = .93 - .10 * min(1, t * 3)
            sx = px * f if px <= .02 else .02 + (px - .02) * (f * fore + (1 - fore) * .42)
            crease = .0026 * math.sin((sx + h * .4) * 190) * math.exp(-((sx - .060) / .030) ** 2) * fore + .0022 * math.sin(h * 120 + 2 * math.sin(px * 40)) * min(1, t * 2) * (1 - t * .5)
            sz = pz * (.96 - .06 * min(1, t * 2.4) - .02 * t) + (crease if pz > 0 else -crease)
            row.append((sx - .012 * t + crease * .7, h + (.004 * math.cos(px * 20) if j == 32 else 0), -sz))
        rows.append(row)
    k.loft(rows, fin, col, True)
    lip = rows[-1]                                           # it is hollow, with a padded rim
    mid = np.mean(np.array(lip), axis=0)
    inner = lambda d: [tuple(mid + (np.array(p) - mid) * .93 - np.array([0, d, 0])) for p in lip]
    k.rope([*lip, lip[0]], .0058, fin, tuple(c * .8 for c in col), 10)
    k.loft([inner(d)[::-1] for d in (0, .05, .11)], 'felt', tuple(c * .5 for c in FELT), True)
    k.poly(inner(.11), 'void', INK)
    front = [max(r, key=lambda p: p[0]) for r in rows]       # eyelets, and a lace that hangs loose
    for j in range(13, 31, 3):
        p = front[j]
        for s in (-1, 1):
            k.sphere((p[0] - .009, p[1], s * .0195), .0028, 'brass', BRASS, 10, 6)
        k.rope([(p[0] - .008, p[1], -.0195), (p[0] + .0035, p[1] + .004, 0), (p[0] - .008, p[1] + .010, .0195)], .0014, 'canvas', lace, 6, .01)
    p = front[29]
    for s in (-1, 1):
        k.rope([(p[0] - .008, p[1] + .004, s * .019), (p[0] + .010, p[1] - .006, s * .030), (p[0] + .014, p[1] - .055, s * (.036 + .006 * side)), (p[0] + .018, p[1] - .105, s * .030 + .008)], .0014, 'canvas', lace, 6, .03)


def carpet(k):
    """Hand of the ring's weavers: bands of two undyed wools, fringed at both ends."""
    p, f, uv, _ = drape.get('rug')
    bands = [(.10, .13), (.17, .235), (.26, .275), (.60, .615), (.66, .70), (1.20, 1.24), (1.50, 1.515), (1.74, 1.86), (1.90, 1.915), (2.20, 2.265), (2.30, 2.33)]
    middle = uv.reshape(-1, 4, 2).mean(axis=1)
    k.solid('rug', p, f, 'carpet', [RUG_B if any(a <= x <= b for a, b in bands) else tuple(c * (1.0 + .10 * math.sin(y * 2.1 + x * 1.3)) for c in RUG_A) for x, y in middle], uv)
    u0, w0, u1, w1 = RUG
    for u, s in ((u0, -1), (u1, 1)):
        for i in range(92):
            w = w0 + .012 + (w1 - w0 - .024) * i / 91
            long, lean = .040 + .022 * k.rng.random(), (k.rng.random() - .5) * .030
            if s < 0 and w > w1 - .14:                       # the lifted corner has lost its own
                continue
            k.rope([(u - s * .004, .0055, -w), (u + s * long * .5, .0034, -(w + lean * .35)), (u + s * long, .0024, -(w + lean))], .0022, 'carpet', RUG_A, 5)
