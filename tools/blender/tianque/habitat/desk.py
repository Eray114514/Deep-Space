"""The desk under the window: screen, lamp, cup, notebook, papers, and its chair."""
from joinery import *

U0, W0, U1, W1 = DESK
T = DESK_TOP
SEAT = (.150, .155, .150)


def build(k):
    k.group = 'Cabin'
    top(k)
    pedestal(k)
    screen(k)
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
        k.plate(rounded(6.04, W0 + .055, 6.80, W0 + .375, .010, 5), .0014, .0014, 'leather', HIDE, .0009)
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


def screen(k):
    """Thin as a slate on a brass stem; turned a little towards the chair."""
    w, h, y = .72, .405, T + .085
    y0, y = y, -h / 2                        # it tilts about its own middle
    with k.at(6.96, y0 + h / 2, -6.385, ry=math.radians(-13), rx=math.radians(-4)):
        k.plate(rounded(-w / 2 - .005, y - .005, w / 2 + .005, y + h + .005, .007, 5), .0052, .0104, 'dark', GRAPHITE, .0018, back=True)
        k.plate(rounded(-w / 2 - .0035, y - .0035, w / 2 + .0035, y + h + .0035, .0055, 5), .0058, .0012, 'gloss', INK, .0004)
        k.picture(-w / 2, y, w / 2, y + h, .00595, page('desk'), gain=1.0)
        k.anchor('screen', at=(0, y + h / 2, .006), size=[w, h])
        k.slab((-.050, y + h / 2 - .050, -.017), (.050, y + h / 2 + .050, -.005), 'dark', GRAPHITE, .003)
    k.rope([(6.965, T + .006, -6.445), (6.965, T + .20, -6.445), (6.962, T + .275, -6.410)], .0085, 'brass', BRASS, 18, .05)
    k.rest('screen', 6.90, T, -6.42)
    with k.level(T):
        k.plate(rounded(6.86, 6.355, 7.07, 6.500, .012, 6), .006, .006, 'dark', GRAPHITE, .0015)
    k.rope([(7.01, T + .26, -6.435), (7.05, T + .10, -6.50), (7.12, T + .012, -6.52), (7.195, T + .010, -6.535), (7.20, T - .02, -6.535)], .0028, 'seal', RUBBER, 8, .03)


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
    sheet_of(k, 7.25, 6.14, math.radians(-15), (.148, .210), 'paper.c', .0006, .014, (1, -1))


def notebook(k):
    """Open at the ribbon; the pages rise to the fold and fall away."""
    turn = math.radians(5)
    with k.frame((6.34, T + .0014, -(W0 + .20)), (math.cos(turn), 0, math.sin(turn)), (math.sin(turn), 0, -math.cos(turn))):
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
