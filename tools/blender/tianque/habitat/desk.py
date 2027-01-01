"""The desk under the window: the work station with its keys, lamp, cup, notebook, papers, and its chair."""
from joinery import *

U0, W0, U1, W1 = DESK
T = DESK_TOP
SEAT = (.150, .155, .150)
MAT = (6.04, W0 + .055, 7.06, W0 + .345)
CASE, CASE_DARK = (.335, .325, .300), (.034, .036, .039)      # the machine: a pale shell, a dark face
GROMMET = (7.20, W1 - .050)


def build(k):
    k.group = 'Cabin'
    top(k)
    pedestal(k)
    station(k)
    keyboard(k)
    pointer(k)
    lamp(k)
    papers(k)
    notebook(k)
    cup(k)
    chair(k)


def top(k):
    with k.along('x'):
        # the front edge is drawn under, so that the board looks thin
        sec = [(T - .030, -W0 - .034), (T - .012, -W0 - .003), *[(T - .0055 + .0055 * math.sin(math.radians(a)), -W0 - .0055 + .0055 * math.cos(math.radians(a))) for a in (0, 30, 60, 90)], (T, -W1), (T - .030, -W1)]
        k.section(sec, U0, U1, 'wood', WALNUT)
    # a blotter of leather let into the board
    with k.level(T):
        k.plate(rounded(*MAT, .010, 5), .0014, .0014, 'leather', HIDE, .0009)
    # rail along the back that keeps things from the wall, and holds the leads
    with k.along('x'):
        k.slab((U0, T, -(W1 + .008)), (U1, T + .030, -(W1 - .012)), 'wood', WALNUT, .0025)
    k.turned((7.20, T, -(W1 - .050)), [(.030, 0), (.030, .0018), (.024, .0026), (.0225, -.004), (0, -.004)], 'seal', RUBBER, 32)
    # left end stands on a thin board, a tie bar under it
    k.slab((U0 + .010, 0, -W1), (U0 + .030, T - .030, -(W0 + .05)), 'dark', UMBER, .002)
    k.slab((U0 + .03, .30, -(W1 - .03)), (7.43, T - .034, -(W1 - .046)), 'panel', SHELL, .002)
    k.rope([(U0 + .03, T - .070, -(W0 + .30)), (7.43, T - .070, -(W0 + .30))], .009, 'dark', GRAPHITE, 14)


def pedestal(k):
    a, b = 7.43, U1
    k.box((a, .075, -W1), (b, T - .030, -(W0 + .062)), 'panel', SHELL, only=['-x', '+x'])
    k.box((a + .02, 0, -W1), (b, .076, -(W0 + .11)), 'dark', UMBER, only=['+z', '-x'])
    with k.ahead(W0 + .040):
        k.sheet(rect(a, .075, b, T - .030), -.0225, 'dark', UMBER)
        ys = [.079, .345, .545, T - .034]
        for y0, y1 in zip(ys, ys[1:]):
            o = offset(rect(a + .002, y0, b - .004, y1), .0018)
            m = (a + b) / 2
            pull = rounded(m - .06, y1 - .046, m + .06, y1 - .022, .0119, 7)
            with k.along('x'):
                k.plate(o, 0, .020, 'panel', SHELL, .0018, [pull])
            k.finger(m - .06, y1 - .046, m + .06, y1 - .022, 0, .014)


def station(k):
    """His own machine: a display with its computer behind it, on a foot he can push about.
    Pale shell, dark face, a pane of glass over both; what heats it goes out at the top."""
    w, h = .72, .405
    sx, sz, mid = 6.885, 6.405, T + .318
    ry, rx = math.radians(-11), math.radians(-5)
    with k.at(sx, mid, -sz + .030, ry=ry, rx=rx), k.along('x'):
        X, lo, hi = w / 2, -h / 2, h / 2
        face = rounded(-X - .0105, lo - .0250, X + .0105, hi + .0125, .013, 7)
        # the frame that holds the pane, then the pane: its edge stands free in a fine groove
        with k.whole():
            k.plate(face, .0, .0150, 'plastic', CASE_DARK, .0030, [offset(face, .0032)])
            k.band(offset(face, .0032), offset(face, .0032), -.0022, -.0040, 'void', INK)
            k.sheet(offset(face, .0032), -.0040, 'void', INK)
        pane = offset(face, .0040)
        k.plate(pane, .0008, .0040, 'gloss', INK, .0009, steps=3)
        k.picture(-X, lo, X, hi, .00115, page('desk'), gain=1.0)
        k.anchor('screen', at=(0, 0, .002), size=[w, h])
        # eye, its lamp, two microphones; under the picture a row for the hand to wake it
        k.turned((0, hi + .0056, .0008), [(.0031, 0), (.0031, .0005), (.0024, .0005), (.0021, .0001), (0, .0001)], 'alloy', GUN, 28, (0, 0, 1))
        k.sheet(circle(0, hi + .0056, .0012, 16), .00145, 'gloss', (.02, .03, .06))
        k.sheet(circle(.0105, hi + .0056, .00085, 12), .00125, 'signal', tuple(c * .55 for c in GREEN))
        for x in (-.020, .020 + .004):
            k.sheet(circle(x, hi + .0056, .0006, 8), .00125, 'void', INK)
        k.sheet(slot(-.0095, .0095, lo - .0120, .0009, 4), .00125, 'signal', tuple(c * .38 for c in ICE))
        # the shell: full in the middle, drawn in to a fine edge
        n = 52
        ring = lambda d, z, r: [(x, y, z) for x, y in _ring(-X - .0095 + d, lo - .0240 + d, X + .0095 - d, hi + .0115 - d, r, n)]
        rows = [ring(0, -.0150, .012), ring(.0006, -.0185, .012), ring(.006, -.0215, .014), ring(.030, -.0265, .022), ring(.060, -.0330, .030), ring(.078, -.0410, .032), ring(.088, -.0490, .032), ring(.094, -.0525, .030), ring(.102, -.0540, .028)]
        k.loft([r[::-1] for r in rows], 'plastic', CASE, True)
        back = [(x, y) for x, y, _ in rows[-1]]
        x0, y0 = np.min(back, axis=0); x1, y1 = np.max(back, axis=0)
        with k.frame((0, 0, -.0540), (-1, 0, 0), (0, 1, 0)):       # seen from behind
            vents = [slot(-.145 + i * .0145, -.145 + i * .0145, 0, .0026, 5) for i in range(21)]
            vents = [[(px + (py > 0) * .0, py * 1.0 + y1 - .030 + (.014 if py > 0 else -.014)) for px, py in v] for v in vents]
            bay = rounded(-.118, y0 + .012, .020, y0 + .050, .006, 4)
            plate_ = rounded(-.056, -.052, .056, .060, .010, 5)
            k.sheet([(-x, y) for x, y in reversed(back)], 0, 'plastic', CASE, [*vents, bay, plate_])
            for v in vents:
                k.band(v, v, 0, -.008, 'plastic', CASE_DARK); k.sheet(v, -.008, 'void', INK)
            k.band(bay, bay, 0, -.014, 'plastic', CASE_DARK); k.sheet(bay, -.014, 'plastic', CASE_DARK)
            for i, (px, half) in enumerate(((-.100, .0065), (-.076, .0046), (-.056, .0046), (-.036, .0046), (-.010, .0100))):
                o = rounded(px - half, y0 + .0285, px + half, y0 + .0355, .0026, 4)
                k.sheet(offset(o, -.0011), -.0136, 'steel', GUN, [o]); k.sheet(o, -.0137, 'void', INK)
            k.band(plate_, plate_, 0, -.003, 'plastic', CASE_DARK); k.sheet(plate_, -.003, 'plastic', CASE_DARK)
            k.plate(offset(plate_, .0016), .0012, .004, 'alloy', GUN, .0012)
            for px in (-.040, .040):
                for py in (-.036, .044):
                    k.screw(px, py, .0012, .0036)
            # the hinge: a fork on this plate, a barrel in it
            for s in (-1, 1):
                k.slab((s * .0225 - .0045, -.014, .001), (s * .0225 + .0045, .014, .034), 'dark', GRAPHITE, .003, 3)
                k.turned((s * .0272, 0, .0235), [(.0095, 0), (.0095, .0016), (.0075, .0026), (0, .0026)], 'steel', GUN, 28, (s, 0, 0))
            k.turned((-.0178, 0, .0235), [(.0125, 0), (.0135, .0010), (.0135, .0346), (.0125, .0356)], 'alloy', ALLOY, 32, (1, 0, 0))
            # what goes in below: power, and the line to the ring
            leads = []
            for px, rr, col in ((-.100, .0044, INK), (-.010, .0062, (.05, .05, .055))):
                k.slab((px - rr - .0016, y0 + .0275, -.013), (px + rr + .0016, y0 + .0365, .0150), 'plastic', col, .0022, 3)
                leads.append(k.world((px, y0 + .032, .014)))
                leads.append(k.world((px, y0 + .022, .030)))
            pivot = k.world((0, 0, .0235))
    # foot: a slab with a cable clip on its neck
    bx, bz = float(pivot[0]), float(pivot[2])
    turn = ry
    with k.at(bx, T, bz, ry=turn):
        with k.level(0):
            o = rounded(-.118, -.040, .118, .128, .014, 7)
            o = [(x, -y) for x, y in reversed(o)]
            k.plate(offset(o, .002), .0016, .0016, 'seal', RUBBER, .0006, steps=1)
            k.plate(o, .0105, .0090, 'alloy', GUN, .0030)
            k.plate(rounded(-.034, -.020, .034, .018, .006, 5), .0125, .003, 'dark', GRAPHITE, .0014)
        k.rest('screen', .05, .0, .06)
        top = mid - T
        rows = []
        for t in np.linspace(0, 1, 17):                       # the neck: wide and flat below, slender at the hinge
            y = .012 + (top - .012) * t
            a, b = .027 - .0105 * t ** .8, .0085 - .0022 * t
            z = -.006 * math.sin(math.pi * t) - .002 * (1 - t)
            rows.append([(a * np.sign(math.cos(q)) * abs(math.cos(q)) ** .55, y, z - b * np.sign(math.sin(q)) * abs(math.sin(q)) ** .7) for q in np.linspace(0, 2 * math.pi, 33)[:-1]])
        k.loft(rows, 'alloy', ALLOY, True)
        y = top * .46
        k.slab((-.0150, y - .009, -.0300), (.0150, y + .009, -.0095), 'dark', GRAPHITE, .0035, 3)
        clip = [k.world((x, y, -.0215)) for x in (.0055, -.0055)]
        foot = [k.world((x, .0062, -.064)) for x in (.0085, -.0035)]
        over = [k.world((x, y + .07, -.030)) for x in (.0065, -.0055)]
    gx, gz = GROMMET
    for i, (r_, col) in enumerate(((.0027, RUBBER), (.0034, (.030, .031, .034)))):
        end = gx + (i - .5) * .012
        a = (np.array(clip[i]) + np.array(foot[i])) / 2 + np.array((.004 * (1 - 2 * i), -.030, -.012))
        k.rope([tuple(leads[2 * i]), tuple(leads[2 * i + 1]), tuple(over[i]), tuple(clip[i]), tuple(a), (foot[i][0] + .035, T + r_ + .0004, foot[i][2] - .012), (end - .060, T + r_ + .0004, -gz + .010 * (1 - 2 * i)), (end - .010, T + r_ + .002, -gz), (end, T - .020, -gz)], r_, 'seal', col, 10, .035, 7)


def _ring(x0, y0, x1, y1, r, n):
    """A rounded rectangle of a fixed number of points that lie at the same places at every size."""
    out = []
    for cx, cy, a0, (dx, dy), long in ((x1 - r, y0 + r, -90, (0, 1), y1 - y0 - 2 * r), (x1 - r, y1 - r, 0, (-1, 0), x1 - x0 - 2 * r), (x0 + r, y1 - r, 90, (0, -1), y1 - y0 - 2 * r), (x0 + r, y0 + r, 180, (1, 0), x1 - x0 - 2 * r)):
        m = n // 4 - 4
        arc_ = [(cx + r * math.cos(math.radians(a0 + 90 * i / 8)), cy + r * math.sin(math.radians(a0 + 90 * i / 8))) for i in range(9)]
        out += arc_ + [(arc_[-1][0] + dx * long * i / m, arc_[-1][1] + dy * long * i / m) for i in range(1, m)]
    return out


def keyboard(k):
    """Short, flat, metal; every key a dish of its own."""
    turn, x, w = math.radians(3), 6.655, W0 + .172
    with k.frame((x, T + .0014, -w), (math.cos(turn), 0, math.sin(turn)), (math.sin(turn), 0, -math.cos(turn))), k.along('x'):
        L, D = .296, .112
        k.rest('keys', .0, -D / 2 + .012, 0)
        for s in (-1, 1):
            for q in (-D / 2 + .012, D / 2 - .012):
                k.turned((s * (L / 2 - .018), q, 0), [(.0055, 0), (.0055, .0022)], 'seal', RUBBER, 16, (0, 0, 1))
        o = rounded(-L / 2, -D / 2, L / 2, D / 2, .009, 6)
        well = rounded(-L / 2 + .0050, -D / 2 + .0055, L / 2 - .0050, D / 2 - .0060, .004, 4)
        # the case leans: shear what is drawn flat
        with _lean(k, .0035 / D):
            k.plate(o, .0098, .0078, 'alloy', GUN, .0024, [well])
            k.sheet(well, .0052, 'dark', INK)
            rows = [(.0115, [1] * 15), (.0190, [1] * 13 + [1.9]), (.0190, [1.45] + [1] * 12 + [1.45]), (.0190, [1.7] + [1] * 11 + [2.2]), (.0190, [2.2] + [1] * 10 + [2.7]), (.0190, [1.2, 1.2, 1.2, 6.1, 1.2, 1, 1, 1, 1])]
            top = D / 2 - .0068
            for high, keys in rows:
                total, at = sum(keys), -L / 2 + .0058
                unit_ = (L - .0116) / total
                for i, size in enumerate(keys):
                    a, b = at + .0009, at + size * unit_ - .0009
                    at += size * unit_
                    accent = high < .012 and i == 0
                    col = RUST_KEY if accent else (.105, .108, .110) if (size > 1.3 and size < 5) or high < .012 else (.235, .232, .220)
                    _key(k, a, top - high + .0009, b, top - .0009, .0052, .0112, col)
                top -= high


RUST_KEY = (.470, .125, .022)


@contextmanager
def _lean(k, by):
    saved = k.M
    m = np.eye(4); m[2, 1] = by
    k.M = saved @ m
    try:
        yield
    finally:
        k.M = saved


def _key(k, x0, y0, x1, y1, z0, z1, col):
    """A cap: sides that lean in, a rounded rim, a shallow dish."""
    r = .0016
    a = rounded(x0, y0, x1, y1, r, 2)
    b, c, d = offset(a, .0007), offset(a, .0012), offset(a, .0034)
    with k.whole():
        k.band(a, b, z0, z1 - .0006, 'plastic', col); k.band(b, c, z1 - .0006, z1, 'plastic', col)
        k.band(c, d, z1, z1 - .0004, 'plastic', col); k.sheet(d, z1 - .0004, 'plastic', col)


def pointer(k):
    """A low pebble for the hand, split down the middle, with a wheel."""
    x, w, turn = 6.925, W0 + .165, math.radians(-6)
    with k.at(x, T + .0014, -w, ry=turn):
        k.rest('pointer', 0, 0, .0)
        n = 40
        def ring(s, y, back=.0):
            return [(.0305 * s * np.sign(math.cos(q)) * abs(math.cos(q)) ** .78 * (1 - .07 * math.sin(q)), y + back * math.sin(q), .0540 * s * np.sign(math.sin(q)) * abs(math.sin(q)) ** .78) for q in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
        with k.lying():
            k.sheet([(a, -c) for a, _, c in ring(.95, 0)][::-1], .0, 'seal', RUBBER)
        rows = [ring(.93, .0), ring(.95, .0015), ring(.985, .0035), ring(1, .0075), ring(.985, .0135, .001), ring(.93, .0200, .002), ring(.83, .0255, .003), ring(.68, .0295, .0035), ring(.48, .0322, .003), ring(.25, .0336, .002), ring(.03, .0340, .0)]
        k.loft([r[::-1] for r in rows[:4]], 'dark', GRAPHITE, True)
        k.loft([r[::-1] for r in rows[3:]], 'plastic', CASE, True, (False, True))
        # the gap between its two keys, and the wheel that stands in it
        line = [(0, y + .0002, z) for y, z in ((.0213, -.0455), (.0258, -.0400), (.0296, -.0320), (.0324, -.0210), (.0336, -.0100))]
        k.rope(line, .0008, 'void', INK, 6)
        k.turned((-.0032, .0255, -.0290), [(.0075, 0), (.0082, .0008), (.0082, .0056), (.0075, .0064)], 'seal', (.045, .046, .048), 24, (1, 0, 0))


def lamp(k):
    x, w = 7.66, 6.40
    k.rest('desk lamp', x + .05, T, -w)
    with k.lit('Cabin.desk'):
        k.turned((x, T, -w), [(.070, 0), (.072, .0015), (.072, .0075), (.0705, .0095), (.0125, .0105), (.0125, .018), (0, .018)], 'dark', GRAPHITE, 56)
        k.rope([(x, T + .010, -w), (x, T + .425, -w)], .0052, 'brass', BRASS, 18)
        y = T + .405
        k.turned((x, y - .014, -w), [(.0095, 0), (.0110, .0015), (.0110, .0265), (.0095, .028), (0, .028)], 'dark', GRAPHITE, 28)
        a, b = x - .50, x + .075
        with k.along('x'):
            k.slab((a, y - .0045, -w - .0125), (b, y + .0055, -w + .0125), 'dark', GRAPHITE, .0022)
        with k.under(y - .0045):
            k.sheet(rect(a + .018, -w - .0068, a + .330, -w + .0068), .0002, 'lamp', tuple(c * .9 for c in WARM))
            k.lamp((a + .174, -w, .004), (0, .10, 1), WARM, 3.0, .30, .013, 165)


def sheet_of(k, x, w, turn, size, name, lift=.0005, curl=.010, corner=(1, 1)):
    """One sheet of paper: flat but for a corner that has never lain down."""
    sx, sy = size
    u0, v0, u1, v1 = page(name)
    n, m = 12, 16
    pts, uv = [], []
    for j in range(m + 1):
        for i in range(n + 1):
            a, b = i / n, j / m
            ca, cb = (a if corner[0] > 0 else 1 - a), (b if corner[1] > 0 else 1 - b)
            z = lift + curl * max(0, ca + cb - 1.42) ** 1.7 * 3.4 + .0011 * (1 + math.sin(a * 5 + b * 3)) * min(1, 4 * min(a, 1 - a))
            pts.append(((a - .5) * sx, (b - .5) * sy, z)); uv.append((u0 + (u1 - u0) * a, v1 + (v0 - v1) * b))
    faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(m) for i in range(n)]
    with k.frame((x, T, -w), (math.cos(turn), 0, math.sin(turn)), (math.sin(turn), 0, -math.cos(turn))):
        k.solid('paper', pts, faces, 'photo', (.6, .6, .6), [uv[i] for f in faces for i in f])


def papers(k):
    sheet_of(k, 5.70, 6.30, math.radians(9), (.210, .297), 'paper.b', .0006, .012, (-1, 1))
    sheet_of(k, 5.80, 6.26, math.radians(-6), (.210, .297), 'paper.a', .0034, .016)
    sheet_of(k, 7.245, 6.135, math.radians(-15), (.148, .210), 'paper.c', .0006, .014, (1, -1))


def notebook(k):
    """Open at the ribbon; the pages rise to the fold and fall away."""
    turn = math.radians(5)
    with k.frame((6.255, T + .0014, -(W0 + .20)), (math.cos(turn), 0, math.sin(turn)), (math.sin(turn), 0, -math.cos(turn))):
        w, h, n = .145, .205, 18
        k.plate(rounded(-w - .004, -h / 2 - .003, w + .004, h / 2 + .003, .006, 5), .0022, .0022, 'leather', (.040, .055, .050), .001)
        u0, v0, u1, v1 = page('notes')
        for s in (-1, 1):
            prof = [(s * w * t, .0024 + (.0085 if s < 0 else .0062) * min(1, t * 9) ** .5 * (1 - .50 * t) - .0016 * math.exp(-t * 14)) for t in (i / n for i in range(n + 1))]
            pts = [(x, y, z) for y in (-h / 2, h / 2) for x, z in prof]
            faces = [(i, i + 1, n + 2 + i, n + 1 + i) if s > 0 else (i + 1, i, n + 1 + i, n + 2 + i) for i in range(n)]
            uvs = [((u0 + u1) / 2 + s * (u1 - u0) / 2 * (i % (n + 1)) / n, v1 if i <= n else v0) for i in range(2 * n + 2)]
            k.solid('page', pts, faces, 'photo', (.6, .6, .6), [uvs[i] for f in faces for i in f])
            for y, d in ((-h / 2, -1), (h / 2, 1)):          # the block of leaves under it
                edge = [(x, y, z) for x, z in prof] + [(x, y, .0022) for x, z in prof]
                q = [(i, i + 1, n + 2 + i, n + 1 + i) for i in range(n)]
                k.mesh(edge, q if (d > 0) == (s > 0) else [f[::-1] for f in q], 'paper', (.60, .56, .48))
            x, z = prof[-1]
            k.box((x - .0004, -h / 2, .0022), (x + .0004, h / 2, z), 'paper', (.60, .56, .48))
        k.rope([(-.002, h / 2, .0075), (.004, .02, .0088), (.012, -h / 2 - .004, .0058), (.018, -h / 2 - .045, .0010)], .0010, 'canvas', (.35, .06, .03), 6)
        # the pen across the right hand page
        a, d = np.array([.040, -.062, .0125]), np.array([.62, .78, -.010])
        d = d / np.linalg.norm(d)
        k.turned(tuple(a), [(.0004, 0), (.0011, .004), (.0034, .016), (.0044, .019), (.0046, .060), (.0046, .098), (.0041, .1385), (0, .139)], 'dark', INK, 24, tuple(d))
        k.turned(tuple(a + d * .086), [(.0050, 0), (.0052, .001), (.0052, .004), (.0050, .005)], 'brass', BRASS, 24, tuple(d))


def cup(k):
    """Stoneware with a dark glaze that stops short of the foot; coffee in it, a ring where it stood."""
    x, w, y = 6.36, 6.415, T
    glaze = (.055, .075, .085)
    k.rest('cup', x + .015, y, -w)
    k.turned((x, y, -w), [(.0270, 0), (.0300, .0015), (.0335, .008)], 'stone', (.30, .24, .18), 48)
    k.turned((x, y, -w), [(.0335, .008), (.0400, .030), (.0415, .060), (.0405, .0855), (.0398, .0875), (.0384, .0868), (.0378, .080), (.0385, .066)], 'ceramic', glaze, 56)
    k.turned((x, y, -w), [(.0386, .0655), (0, .0655)], 'gloss', (.030, .014, .006), 40)
    a = math.radians(205)
    k.rope([(x + (.0395 + r) * math.cos(a), y + h, -w + (.0395 + r) * math.sin(a)) for r, h in ((-.002, .072), (.018, .070), (.027, .054), (.022, .036), (.0005, .028))], .0050, 'ceramic', glaze, 12, .012, 5)
    with k.level(T):
        k.sheet(circle(5.99, 6.12, .031, 48), .0003, 'print', (.085, .043, .020), [circle(5.9905, 6.1205, .0292, 48)])


def chair(k):
    """A shell on a stem: padded seat, a back that leans, four flat feet."""
    with k.into('Chair'), k.at(CHAIR[0], 0, -CHAIR[1]):
        k.rest('chair', .285 * math.sin(math.pi / 4), 0, .285 * math.cos(math.pi / 4))
        for i in range(4):
            with k.at(ry=math.pi / 4 + i * math.pi / 2):
                sec = lambda t: [(-.030 + .010 * t, .0), (.030 - .010 * t, .0), (.026 - .010 * t, .020 - .009 * t), (-.026 + .010 * t, .020 - .009 * t)]
                rows = [[(q[0], q[1] + .012 + .030 * (1 - t) ** 2, .020 + .285 * t) for q in sec(t)] for t in np.linspace(0, 1, 9)]
                k.loft(rows, 'alloy', GUN, True, (False, True))
                k.turned((0, 0, .285), [(.018, 0), (.0195, .002), (.0195, .010), (.017, .013), (0, .013)], 'seal', RUBBER, 24)
        k.turned((0, .012, 0), [(.052, 0), (.052, .030), (.040, .042), (.0265, .046), (.0265, .235), (.0245, .238), (.0165, .239), (.0165, .385), (.060, .392), (.075, .400), (0, .400)], 'alloy', GUN, 40)

        def dish(s, t, h=0.0):
            """The seat, z towards its back: a shell that rises at the sides and falls away in front."""
            y = .432 + .030 * abs(s) ** 2.6 + (.016 * t * t if t > 0 else -.022 * abs(t) ** 3) + h
            q = 1 - .13 * abs(s) ** 4 * abs(t) ** 4
            return .238 * s * q, y, .225 * t * q + .010
        ts = np.linspace(-1, 1, 23)
        k.loft([[dish(s, t, -.016 * (1 - max(abs(s), abs(t)) ** 8)) for s in ts[::-1]] for t in ts], 'plastic', UMBER)
        puff = lambda s, t: .030 * (1 - abs(s) ** 6) ** .5 * (1 - abs(t) ** 6) ** .5 + .0022 * math.sin(s * 9 + t * 4) * (1 - max(abs(s), abs(t))) - .010 * math.exp(-((s / .55) ** 2 + ((t - .1) / .5) ** 2))
        k.loft([[dish(s, t, .002 + puff(s, t)) for s in ts] for t in ts], 'wool', SEAT)
        rim = [dish(s, -1, .001) for s in ts] + [dish(1, t, .001) for t in ts[1:]] + [dish(s, 1, .001) for s in ts[::-1][1:]] + [dish(-1, t, .001) for t in ts[::-1][1:]]
        k.rope(rim, .0055, 'leather', HIDE, 8)

        def back(s, t, d=0.0):
            """Bent about the sitter."""
            a, r = s * .56, .40
            q = 1 - .06 * abs(s) ** 4 * abs(2 * t - 1) ** 4
            return (r + d) * math.sin(a) * q, .545 + .40 * t, .265 + .085 * t + .012 * math.sin(math.pi * t) + (r + d) * math.cos(a) - r
        us, vs = np.linspace(-1, 1, 25), np.linspace(0, 1, 21)
        full = lambda s, t: .024 * (1 - abs(s) ** 6) ** .5 * (1 - abs(2 * t - 1) ** 6) ** .5
        k.loft([[back(s, t, -full(s, t)) for s in us[::-1]] for t in vs], 'wool', SEAT)
        k.loft([[back(s, t, .010) for s in us] for t in vs], 'wood', WALNUT)
        edge = [(s, 0) for s in us] + [(1, t) for t in vs[1:]] + [(s, 1) for s in us[::-1][1:]] + [(-1, t) for t in vs[::-1][1:]]
        k.rope([back(s, t, .004) for s, t in edge], .0066, 'leather', HIDE, 8)
        for s in (-1, 1):
            k.rope([(s * .040, .405, .060), (s * .045, .418, .200), (s * .052, .470, .262), (s * .058, .600, .292), (s * .058, .700, .306)], .0075, 'alloy', GUN, 12, .05)
