"""Hull shop: a curved piece of the outer skin on its tilting frame, two tiles
off, a robot arm reading the gap; spare panels in the rack, a bench beside."""
from bay_parts import *
from bay_shop import REAR, bench_short, canopy, crane

RADIUS = 4.4                     # of the skin
SPAN = .33                       # half its angle
SKIN = [(.34, .345, .35), (.27, .275, .28), (.40, .405, .41)]


def build(k, w, h, seed=1, mirror=False):
    H = h - SILL
    with k.at(mirror='x' if mirror else None):
        floor(k, w, 6, DECK, ramps=[(-3.0, .5)])
        skirting(k, -w, w)
        wall(k, -w, w, [.12, 2.72, 3.62, H], [(3, 3, 3), (1,), (4, 5, 4)], [[SLATE], [SLATE], [SLATE]])
        lining(k, w)
        duct(k, -w + .06, w - .06, H - .62, BACK + .62, outlets=(-w * .55, 0, w * .55))
        light_bar(k, -w + 1.4, -.5, 5.95, -1.9, 460, H)
        light_bar(k, .5, w - 1.4, 5.95, -1.9, 460, H)
        x1 = w - .42
        x0 = x1 - 5.6
        canopy(k, x0, x1, seed, 'HULL SHOP')
        bench_short(k, x0 + .06, x1 - .06, seed)
        panel_rack(k, -w + .40, -w + 4.0, H)
        booth(k, -2.0)
        base = k.M
        with k.at(-1.55, 0, -2.05, ry=.20):
            easel(k)
            with k.at(0, 1.86, .10, rx=-.13):
                skin = np.linalg.inv(base) @ k.M
        # the hand looks square into the open place of the skin
        aim, out = skin @ (.70, .10, 0, 1), skin @ (0, 0, 1, 0)
        foot = np.array([.45, 0, -.76])
        with k.at(*foot):
            arm(k, aim[:3] - foot, unit3(out[:3]))
        tile_cart(k, -4.9, -1.55, .35)


# ---- the piece of skin

def _at(u, q, d=0.0):
    """Point of the skin: u along it, q the angle over the horizon of its
    middle, d out of the surface."""
    r = RADIUS + d
    return (u, r * math.sin(q), r * math.cos(q) - RADIUS)


def tile(k, u0, u1, q0, q1, col, d=.0, t=.045, m=2, fin='shell', gap=.008):
    """Curved tile with a bevelled edge."""
    b = .012
    g = gap / RADIUS / 2
    u0, u1, q0, q1 = u0 + gap / 2, u1 - gap / 2, q0 + g, q1 - g
    qs = np.linspace(q0, q1, m + 1)
    qi = np.linspace(q0 + b / RADIUS, q1 - b / RADIUS, m + 1)
    pts, f = [], []
    for a, i in zip(qs, qi):
        pts += [_at(u0, a, d - t), _at(u0, a, d - b * .6), _at(u0 + b, i, d), _at(u1 - b, i, d), _at(u1, a, d - b * .6), _at(u1, a, d - t)]
    for r in range(m):
        for c in range(5):
            f.append((r * 6 + c, r * 6 + c + 1, r * 6 + c + 7, r * 6 + c + 6))
    e = m * 6
    f += [(0, 5, 4, 1), (1, 4, 3, 2), (e, e + 1, e + 4, e + 5), (e + 1, e + 2, e + 3, e + 4)]
    k.mesh(pts, f, fin, col)


def easel(k):
    """Frame that carries and tilts the skin; its middle 1.75 m up."""
    W, y = 1.75, 1.86
    with k.at(0, y, .10, rx=-.13):
        us, qs = np.linspace(-W, W, 6), np.linspace(-SPAN, SPAN, 5)
        out = {(2, 1), (3, 1), (3, 2)}
        for i in range(5):
            for j in range(4):
                if (i, j) in out:
                    continue
                tile(k, us[i], us[i + 1], qs[j], qs[j + 1], (SKIN[0], SKIN[1], SKIN[0], SKIN[2])[(i * 3 + j * 5) % 4])
                # fasteners in the corners
                for u in (us[i] + .07, us[i + 1] - .07):
                    for q in (qs[j] + .017, qs[j + 1] - .017):
                        c, n = np.array(_at(u, q, .0012)), np.array([0, math.cos(q), -math.sin(q)])
                        k.mesh([c + np.array([.011 * math.cos(t), 0, 0]) + n * .011 * math.sin(t) for t in np.arange(6) * TAU / 6], [(0, 1, 2, 3, 4, 5)], 'void', INK)
        # carrier under the tiles: skin with cut-outs between its ribs
        tile(k, -W, W, -SPAN, SPAN, DARK_ALLOY, d=-.050, t=.012, m=8, fin='alloy', gap=0)
        for i, j in out:
            a, b, c, e = us[i], us[i + 1], qs[j], qs[j + 1]
            for u in np.linspace(a, b, 4)[1:-1]:
                tile(k, u - .012, u + .012, c + .01, e - .01, ALLOY, d=-.028, t=.022, m=2, fin='steel', gap=0)
            for q in (c + (e - c) * .33, c + (e - c) * .67):
                tile(k, a + .02, b - .02, q - .003, q + .003, ALLOY, d=-.030, t=.020, m=1, fin='steel', gap=0)
            for u in (a + .08, b - .08):
                for q in (c + .02, e - .02):
                    p = np.array(_at(u, q, -.050))
                    n = np.array([0, math.sin(q), math.cos(q)])
                    k.cyl(p, p + n * .030, .016, 'steel', BRONZE, n=8, caps=(False, True))
        # scan line over the open place
        for i in range(8):
            q0, q1 = qs[1] - .02 + (qs[3] - qs[1] + .04) * i / 8, qs[1] - .02 + (qs[3] - qs[1] + .04) * (i + 1) / 8
            u = us[3] + .22
            k.mesh([_at(u - .004, q0, .004), _at(u + .004, q0, .004), _at(u + .004, q1, .004), _at(u - .004, q1, .004)], [(0, 1, 2, 3)], 'signal', dim(ICE, .9))
        # cradle behind: arched ribs, two beams, pads at the edge
        for u in (-1.15, 1.15):
            for a, b in zip(np.linspace(-SPAN, SPAN, 6), np.linspace(-SPAN, SPAN, 6)[1:]):
                k.rhs(_at(u, a, -.13), _at(u, b, -.13), .06, .10, 'graphite', IRON, up=(1, 0, 0), caps=(False, False))
            for s in (-1, 1):
                p = np.array(_at(u, s * (SPAN + .012), -.02))
                k.cbox(tuple(p + (-.07, -.035, -.16)), tuple(p + (.07, .035, .035)), 'graphite', IRON_PALE, .008)
        for q in (-.17, .17):
            p = _at(0, q, -.24)
            k.rhs((-1.55, p[1], p[2]), (1.55, p[1], p[2]), .10, .10, 'graphite', IRON)
    # stand
    for s in (-1, 1):
        x = s * 1.42
        for z, zt in ((.62, -.20), (-.86, -.34)):
            k.rhs((x, .20, z), (x, y - .10, zt), .08, .12, 'shell', PANEL, up=(1, 0, 0), caps=(False, False))
        k.cbox((x - .07, .16, -.95), (x + .07, .29, .72), 'shell', PANEL, .010)
        k.cyl((x - .09, y - .06, -.27), (x + .09, y - .06, -.27), .13, 'graphite', IRON_PALE, n=18)
        k.cyl((x + s * .09, y - .06, -.27), (x + s * .13, y - .06, -.27), .055, 'steel', ALLOY, n=12)
        for z in (-.82, .60):
            castor(k, x, z, .075, turn=.6 * s + z, top=.16)
    k.rhs((-1.42, .225, -.80), (1.42, .225, -.80), .10, .08, 'shell', PANEL)
    k.rhs((-1.42, .225, .30), (1.42, .225, .30), .06, .08, 'graphite', IRON)
    # hand wheel of the tilt
    k.tube([(1.60, y - .06 + .17 * math.cos(t), -.27 + .17 * math.sin(t)) for t in np.linspace(0, TAU, 17)], .012, 'alloy', ALLOY, n=6, caps=(False, False))
    for i in range(3):
        t = TAU * i / 3
        k.cyl((1.58, y - .06, -.27), (1.60, y - .06 + .17 * math.cos(t), -.27 + .17 * math.sin(t)), .009, 'steel', ALLOY, n=6, caps=(False, False))
    k.block('skin frame', (-1.8, -.95), (1.8, .75), 3.2)


def arm(k, aim, out):
    """Six-axis arm on a pedestal. The scanner in its hand looks at the point
    `aim` of a surface that faces `out`."""
    k.cbox((-.42, .012, -.42), (.42, .09, .42), 'graphite', IRON, .012, skip=('-y',))
    k.lathe((0, .09, 0), (0, 1, 0), [(.27, 0), (.27, .05), (.21, .07), (.19, .42), (.23, .45), (.23, .53), (0, .53)], 'shell', PANEL, n=22, cols=[IRON, IRON, PANEL, IRON, IRON, IRON])
    hexes(k, (0, .14, 0), (0, 1, 0), .24, 8, .014)
    A = np.array([0, .86, 0])
    C = aim + out * .66          # wrist
    reach = np.linalg.norm(C - A)
    upper, fore = 1.04, .98      # the elbow stands up between them
    along = (upper ** 2 - fore ** 2 + reach ** 2) / (2 * reach)
    rise = unit3(np.array([0, 1, 0]) - unit3(C - A) * unit3(C - A)[1])
    B = A + unit3(C - A) * along + rise * math.sqrt(max(upper ** 2 - along ** 2, .01))
    # shoulder yoke
    u = unit3((B - A) * (1, 0, 1))
    with k.at(0, 0, 0, ry=math.atan2(-u[2], u[0])):
        k.cbox((-.17, .62, -.21), (.17, .92, -.12), 'shell', PALE, .030)
        k.cbox((-.17, .62, .12), (.17, .92, .21), 'shell', PALE, .030)
    v = np.array([-u[2], 0, u[0]])
    for p, r, L in ((A, .155, .25), (B, .125, .19)):
        k.lathe(p - v * L, v, [(0, 0), (r - .02, 0), (r, .015), (r, 2 * L - .015), (r - .02, 2 * L), (0, 2 * L)], 'graphite', IRON, n=20)
        for s in (-1, 1):
            k.cyl(p + v * s * L, p + v * s * (L + .006), r * .55, 'steel', ALLOY, n=16, caps=(False, True) if s > 0 else (True, True))
    limb(k, A, B, v, (.135, .10), (.105, .085))
    limb(k, B, C, v, (.115, .085), (.075, .065))
    d = -out
    side = unit3(np.cross((0, 1, 0), d))
    k.lathe(C - v * .09, v, [(0, 0), (.075, 0), (.088, .012), (.088, .168), (.075, .18), (0, .18)], 'graphite', IRON, n=18)
    k.lathe(C + d * .05, d, [(.085, 0), (.085, .05), (.062, .055), (.062, .16), (.085, .165), (.085, .20), (0, .20)], 'graphite', IRON, n=16, cols=[ALLOY, IRON, IRON, IRON, ALLOY, ALLOY])
    # scanner head
    e = C + d * .25
    with k.frame(tuple(e), tuple(side), tuple(np.cross(d, side))):
        k.cbox((-.17, -.055, 0), (.17, .055, .10), 'shell', SLATE, .014)
        for s in (-1, 1):
            k.lathe((s * .11, 0, .10), (0, 0, 1), [(.036, 0), (.036, .02), (.028, .02), (.026, .008)], 'steel', DARK_ALLOY, n=14)
            k.sheet(circle(s * .11, 0, .027, 14), .110, 'gloss', INK)
        k.sheet(rect(-.045, -.008, .045, .008), .1012, 'signal', dim(ICE, 1))
    # leads along the arm
    for i, s in enumerate((.12, .15)):
        w = v * s
        k.tube(spline([(.05 * i, .30, .24), A + w * 1.5 + (.10, .05, .02), (A + B) / 2 + w + (.10, .12, .02), B + w + (.03, .16, 0), (B + C) / 2 + (0, .12, 0) + w * .4, C + (0, .10, 0) + w * .3], 3), .014, 'seal', RUBBER, n=8, caps=(False, False))
    k.block('arm', (-.45, -.45), (.45, .45), 1.9)


def limb(k, a, b, v, s0, s1):
    """Tapered shell between two joints: half breadth along v, half height."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit3(b - a)
    u = np.cross(v, d)
    pts = []
    for p, (m, n) in ((a, s0), (b, s1)):
        for c, e in ((-1, -.55), (-.7, -1), (.7, -1), (1, -.55), (1, .55), (.7, 1), (-.7, 1), (-1, .55)):
            pts.append(p + v * m * c + u * n * e)
    f = [(i, (i + 1) % 8, 8 + (i + 1) % 8, 8 + i) for i in range(8)]
    n = np.cross(pts[1] - pts[0], pts[8] - pts[0])
    if np.dot(n, pts[0] - a) < 0:
        f = [q[::-1] for q in f]
    k.mesh(pts, f, 'shell', PALE)


# ---- around it

def booth(k, x):
    """Lit wall behind the frame: light from the side shows every dent."""
    a, b, y0, y1, z = x - 2.5, x + 2.5, .30, 4.35, REAR + .20
    k.plate(rect(a, y0, b, y1), z, .20, 'graphite', GRAPHITE, .012)
    for i in range(6):
        q = a + .42 + i * (b - a - .84) / 5
        k.sheet(rect(q - .035, y0 + .25, q + .035, y1 - .25), z + .0015, 'lamp', dim(DAY, .55))
        k.light('area', (q, (y0 + y1) / 2, z + .02), (0, 0, 1), DAY, 34, size=.07, size_y=y1 - y0 - .5, spread=math.radians(170))
    for i in range(5):
        q = a + .42 + (i + .5) * (b - a - .84) / 5
        k.plate(rect(q - .29, y0 + .20, q + .29, y1 - .20), z + .010, .010, 'shell', SLATE, .004)
    monitor(k, x + 1.75, 1.95, z + .10, .84, .50, 'SCAN', .05, -.05, 6)


def panel_rack(k, x0, x1, H):
    """Hull panels standing in slots, edge on, each a different curve."""
    z0, z1, top = REAR, REAR + 1.35, 3.70
    n = 9
    for z in (z0 + .06, z1 - .06):
        for x in (x0, x1):
            k.cbox((x - .05, 0, z - .06), (x + .05, top, z + .06), 'shell', PANEL, .008, skip=('+y', '-y'))
        for y in (.24, top - .06):
            k.box((x0, y - .06, z - .05), (x1, y + .06, z + .05), 'shell', PANEL, skip=('+x', '-x'))
    k.box((x0, .18, z0), (x1, .22, z1 - .005), 'graphite', IRON, only=['+y', '+z'])
    r = dice('panels')
    for i in range(n + 1):
        x = x0 + .10 + (x1 - x0 - .20) * i / n
        k.cyl((x, .30, z1 - .02), (x, top - .12, z1 - .02), .016, 'steel', DARK_ALLOY, n=8, caps=(False, False))
        if i == n or i in (3, 7):
            continue
        # a panel: pale skin, dark core in its edge
        m = x + (x1 - x0 - .20) / n / 2
        y1 = (3.05, 3.25, 2.70, 0, 3.10, 2.95, 3.25, 0, 2.80)[i]
        c = .03 + .03 * r.random()
        for e, (q, t, fin, col) in enumerate(((-.030, .020, 'shell', PALE), (-.010, .036, 'graphite', INK), (.026, .014, 'alloy', DARK_ALLOY))):
            pts = []
            for y in np.linspace(.30, y1, 5):
                b = c * (1 - ((y - .30) / (y1 - .30) * 2 - 1) ** 2)
                pts += [(m + q + b, y, z1 - .10), (m + q + t + b, y, z1 - .10), (m + q + b, y, z0 + .1), (m + q + t + b, y, z0 + .1)]
            f = []
            for j in range(4):
                f += [(j * 4, j * 4 + 1, j * 4 + 5, j * 4 + 4)]
                f += [(j * 4 + 2, j * 4, j * 4 + 4, j * 4 + 6)] if e == 0 else []
                f += [(j * 4 + 1, j * 4 + 3, j * 4 + 7, j * 4 + 5)] if e == 2 else []
            f.append((16, 17, 19, 18))
            k.mesh(pts, f, fin, col)
        k.sheet(rect(m - .035, .245, m + .035, .285), z1 - .008, 'print', PALE)
    # number board, light under the head
    k.plate(rect(x0 + .1, top + .02, x1 - .1, top + .30), z1, .03, 'shell', PALE, .006)
    text(k, 'SKIN PANELS', .15, SLATE, x0 + .24, top + .10, z1)
    with below(k, top - .122, z1 - .20):
        k.sheet(rect(x0 + .15, -.03, x1 - .15, .03), .001, 'lamp', dim(DAY, .7))
        k.light('area', ((x0 + x1) / 2, 0, .012), (0, -.3, 1), DAY, 70, size=x1 - x0 - .3, size_y=.06, spread=math.radians(165))
    for j in range(2):
        crate(k, x0 + .75 + j * 1.55, top + .02, z0 + .55, 1.3, .62, .9, SLATE if j else GRAPHITE)
    k.block('panel rack', (x0 - .05, z0), (x1 + .05, z1), top)


def tile_cart(k, x, z, turn):
    """The two tiles that came off, on a padded cart, with the lifter."""
    with k.at(x, 0, z, ry=turn):
        for a in (-1, 1):
            for b in (-1, 1):
                castor(k, a * .52, b * .32, .075, turn=a - b, top=.18)
                k.box((a * .55 - .025, .18, b * .35 - .025), (a * .55 + .025, .80, b * .35 + .025), 'graphite', IRON, skip=('+y', '-y'))
        k.cbox((-.62, .18, -.42), (.62, .24, .42), 'graphite', IRON, .008)
        k.cbox((-.66, .80, -.46), (.66, .86, .46), 'shell', PANEL, .010)
        k.box((-.62, .86, -.42), (.62, .875, .42), 'soft', CLOTH, skip=('-y',))
        with k.lying(0, .875):
            for a, t, c in ((-.30, .06, PALE), (.32, -.08, PALE)):
                with k.at(a, 0, 0, rz=t):
                    k.plate(rect(-.27, -.33, .27, .33), .052, .052, 'shell', c, .012)
                    for u, v in corners(-.27, -.33, .27, .33, .07):
                        k.sheet(circle(u, v, .014, 8), .0535, 'void', INK)
        # vacuum lifter lying on one of them
        with k.at(-.30, .928, .02, ry=.5):
            for s in (-1, 1):
                k.lathe((s * .11, 0, 0), (0, 1, 0), [(.070, 0), (.062, .022), (.030, .034), (.022, .070), (0, .072)], 'seal', RUBBER, n=14)
            k.tube([(-.11, .06, 0), (-.11, .10, 0), (.11, .10, 0), (.11, .06, 0)], .014, 'alloy', ALLOY, n=8, bend=.03, steps=2)
        case(k, .05, .241, 0, .62, .24, .44, SLATE)
        k.block('tile cart', (-.66, -.46), (.66, .46), .95)
