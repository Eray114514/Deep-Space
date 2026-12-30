"""Maintenance workshops: a lit bench under a canopy with the tool wall behind
it, the parts store beside it, and a job on the stand in front."""
from bay_parts import *
from bay_tools import board

REAR = BACK + .05                # face of the rear wall
BENCH = .95


def build(k, w, h, seed=0, mirror=False):
    H = h - SILL
    with k.at(mirror='x' if mirror else None):
        shell(k, w, H, seed)
        x0 = -w + .42
        x1 = x0 + 8.9
        canopy(k, x0, x1, seed)
        bench(k, x0 + .06, x1 - .06, seed)
        tower(k, x1 + .62, x1 + 3.30, seed)
        store(k, x1 + 3.42, w - .35, seed)
        job(k, (x1 + w) / 2 + .35, -1.75, seed)
        crane(k, x1 + .28, H)


def shell(k, w, H, seed):
    floor(k, w, 6, DECK, ramps=[(w - 4.6, w - 1.4)])
    skirting(k, -w, w)
    wall(k, -w, w, [.12, 2.72, 3.62, H], [(3, 3, 3), (1,), (4, 5, 4)], [[PANEL, PANEL, PANEL], [SLATE], [SLATE, SLATE, SLATE]])
    lining(k, w)
    duct(k, -w + .06, w - .06, H - .62, BACK + .62, outlets=(-w * .55, 0, w * .55))
    tray(k, -w + .06, w - .06, H - 1.30, BACK + .42, cables=6, seed=seed)
    light_bar(k, -w + 1.4, -.5, 5.55, -2.1, 420, H)
    light_bar(k, .5, w - 1.4, 5.55, -2.1, 420, H)


def canopy(k, x0, x1, seed, name=None, shelves=True):
    """Hood over the bench between two fins; its underside lights the work."""
    y0, y1, z0, z1 = 2.52, 3.08, REAR, REAR + 1.42
    for x, s in ((x0, 1), (x1, -1)):
        a, b = sorted((x, x + s * .055))
        fin = [(0, z0), (0, z0 + .98), (BENCH, z0 + .98), (y0 - .42, z0 + .98), (y0, z1 - .05), (y1 - .02, z1 - .05), (y1 - .02, z0)]
        k.prism_x(fin, a, b, 'shell', SLATE, caps=True)
    a, b = x0 + .055, x1 - .055
    # soffit, pitched up towards the front; its lamp sits behind a lip
    k.prism_x([(y0 + .10, z0), (y0 + .10, z1 - .30), (y0, z1 - .12), (y0, z1 - .06), (y1 - .03, z1 - .06), (y1 - .03, z0)], a, b, 'shell', PANEL)
    with below(k, y0 + .098, (z0 + z1) / 2 - .10):
        for p, q in split(a + .10, b - .10, (1, 1, 1)):
            k.sheet(rect(p + .05, -.070, q - .05, .070), .002, 'lamp', dim(DAY, .8))
        k.light('area', ((a + b) / 2, 0, .02), (0, 0, 1), DAY, 250, size=b - a - .3, size_y=.13, spread=math.radians(165))
    # fascia
    with k.at(z=z1):
        k.field([rect(p, y0 - .012, q, y1) for p, q in split(x0, x1, (3, 2, 3))], 0, .055, 'shell', PALE, gap=.010, bevel=.007)
        text(k, name or 'WORKSHOP %d' % (1 + seed), .115, GRAPHITE, x0 + .22, y0 + .20)
    k.box((x0, y1 - .02, z0), (x1, y1, z1 - .056), 'graphite', GRAPHITE, only=['+y'])
    if shelves:
        loft(k, x0, x1, y1, seed)


def loft(k, x0, x1, y0, seed):
    """Shelving on the canopy: two levels, a light under the upper one."""
    r = dice('loft', seed)
    z0, z1, top, mid = REAR, REAR + .98, y0 + 2.42, y0 + 1.20
    cells = split(x0 + .06, x1 - .06, [1] * max(2, round((x1 - x0) / 2.3)))
    for i, x in enumerate([c[0] for c in cells] + [cells[-1][1]]):
        for z in (z0 + .03, z1 - .03):
            k.rhs((x, y0, z), (x, top - .006, z), .05, .05, 'graphite', GRAPHITE, up=(1, 0, 0), caps=(False, True))
        k.box((x - .015, top - .05, z0), (x + .015, top - .003, z1), 'graphite', GRAPHITE, skip=('-z',))
    for y in (mid, top):
        for z in (z0 + .03, z1 - .03):
            k.box((x0 + .05, y - .085, z - .02), (x1 - .05, y, z + .02), 'graphite', IRON_PALE)
        k.box((x0 + .05, y - .02, z0), (x1 - .05, y - .004, z1 - .05), 'alloy', DARK_ALLOY, only=['+y', '-y'])
    with below(k, mid - .022, z1 - .10):
        k.sheet(rect(x0 + .12, -.018, x1 - .12, .018), .001, 'lamp', dim(DAY, .5))
        k.light('area', ((x0 + x1) / 2, 0, .012), (0, 0, 1), DAY, 70, size=x1 - x0 - .3, size_y=.036, spread=math.radians(170))
    k.cyl((x0 + .06, y0 + .20, z1 - .005), (x1 - .06, y0 + .20, z1 - .005), .010, 'alloy', DARK_ALLOY, n=12)
    # one family of boxes, in runs of equal ones
    for i, (a, b) in enumerate(cells):
        for j, (y, room) in enumerate(((y0, 1.05), (mid, 1.10), (top, .62))):
            n = r.choice((2, 2, 2, 3)) if x1 - x0 > 7 else 2
            cw = (b - a - .16) / n
            ch = r.choice((.42, .56, .84)) if j < 2 else .42
            gone = r.randrange(n + 1) if (i + j) % 3 else n
            col = (SLATE, GRAPHITE, SLATE, IRON)[(i + 2 * j + seed) % 4]
            for m in range(n):
                if m == gone:
                    continue
                x = a + .08 + cw * (m + .5)
                crate(k, x, y, z0 + .54, cw - .05, ch, .74, col, (r.random() - .5) * .02)
                if j < 2 and ch <= .42 and r.random() < .5:
                    crate(k, x, y + ch + .002, z0 + .54, cw - .05, ch, .74, col, (r.random() - .5) * .02)


def bench(k, x0, x1, seed):
    """One long worktop; drawer units under it, two open places to work at."""
    z0, z1 = REAR, REAR + .84
    top_plate(k, x0, x1, BENCH, z0, z1)
    # steel inlay for heavy work, a rubber mat for the fine
    with k.lying(0, BENCH):
        k.plate(rect(x0 + .9, -z1 + .06, x0 + 3.5, -z0 - .16), .003, .003, 'steel', DARK_ALLOY, .0012)
        k.plate(rounded(x0 + 5.0, -z1 + .08, x0 + 6.5, -z0 - .16, .02, 3), .004, .004, 'seal', RUBBER, .0015)
    L = x1 - x0
    units = [(0, .95), (3.15, 4.05), (4.05, 4.95), (L - 1.55, L - .02)]
    for i, (a, b) in enumerate(units):
        a, b = x0 + a, x0 + b
        cabinet(k, a, b, 0, BENCH - .042, z0, z1 - .055, GRAPHITE)
        y = drawers(k, a + .012, b - .012, .092, [(.30, .22, .15, .10), (.36, .20, .10, .10), (.20, .20, .18, .18), (.30, .24, .12, .10)][i], z1 - .055, PANEL, ajar={2: .20} if i == 2 else ())
    # shelf in the open places, with the services behind
    for a, b in ((.95, 3.15), (4.95, L - 1.55)):
        a, b = x0 + a, x0 + b
        k.box((a, .20, z0), (b, .225, z1 - .42), 'graphite', GRAPHITE, only=['+z', '+y'])
        k.sheet(rect(a, .0, b, BENCH - .04), z0 + .04, 'graphite', GRAPHITE)
        k.cyl((a, .70, z0 + .10), (b, .70, z0 + .10), .024, 'alloy', DARK_ALLOY, n=12, caps=(False, False))
        k.cyl((a, .61, z0 + .09), (b, .61, z0 + .09), .016, 'alloy', DARK_ALLOY, n=12, caps=(False, False))
    case(k, x0 + 1.55, .226, z0 + .26, .56, .30, .34, SLATE, turn=.05)
    case(k, x0 + 5.7, .226, z0 + .26, .70, .26, .34, SLATE)
    # supply rail at the rear of the worktop, tool wall over it
    y = BENCH + .145
    k.prism_x([(BENCH, z0), (BENCH, z0 + .070), (BENCH + .018, z0 + .078), (y - .008, z0 + .052), (y, z0 + .044), (y, z0)], x0, x1, 'graphite', GRAPHITE)
    with k.frame((0, BENCH + .018, z0 + .078), (1, 0, 0), (0, y - .026 - BENCH, -.026)):
        for i in range(8):
            q = x0 + .45 + i * (L - .9) / 7
            if i % 3 != 2:
                outlet(k, q - .036, .055, .001, live=i % 2 == 0)
                outlet(k, q + .036, .055, .001, live=False)
            else:
                for s in (-1, 1):
                    k.lathe((q + s * .04, .055, 0), (0, 0, 1), [(.021, 0), (.021, .007), (.014, .008), (.014, .026), (.007, .028), (.007, .010)], 'steel', ALLOY if s > 0 else BRONZE, n=10)
    with k.at(z=z0 + .042):
        board(k, x0 + .30, x0 + 5.55, y + .02, 2.52, seed, 4)
    # at the end of the bench: test set, displays, the paperwork
    k.sheet(rect(x0 + 5.62, y + .02, x1, 2.52), z0 + .012, 'shell', SLATE)
    test_set(k, x0 + 6.05, BENCH, z0 + .36)
    for i, page in enumerate(('ACTUATOR 14-B', 'BENCH SUPPLY')):
        x = x0 + 6.45 + i * 1.06
        swing(k, x - .30, 1.92, z0 + .46, .30, z0 + .012)
        monitor(k, x, 1.92, z0 + .47, .96, .56, page, tilt=.06, turn=(-.10, .10)[i], seed=seed + i)
    keyboard(k, x0 + 7.45, BENCH, z1 - .24)
    tablet(k, x0 + 5.35, BENCH + .004, z1 - .27, .25)
    cup(k, x0 + 8.12, BENCH, z1 - .32)
    vice(k, x0 + 1.30, BENCH + .003, z1 - .20)
    lamp_arm(k, x0 + 4.75, BENCH, z0 + .16)
    valve_block(k, x0 + 5.75, BENCH + .004, z1 - .34)
    # small parts laid out on the mat in the order they came off
    for i in range(6):
        k.lathe((x0 + 6.10 + (i % 3) * .07, BENCH + .004, z1 - .20 - (i // 3) * .08), (0, 1, 0), [(.018, 0), (.018, .009), (.011, .010 + .012 * (i % 3)), (0, .012 + .012 * (i % 3))], 'steel', ALLOY, n=8)
    stool(k, x0 + 2.2, z1 + .42, .4)
    k.block('bench', (x0, z0), (x1, z1), BENCH)


def bench_short(k, x0, x1, seed, tools=2):
    """The same bench at two thirds of its length, for the smaller rooms:
    `tools` bays of tool wall, displays over the rest."""
    z0, z1 = REAR, REAR + .84
    L = x1 - x0
    top_plate(k, x0, x1, BENCH, z0, z1)
    with k.lying(0, BENCH):
        k.plate(rounded(x0 + .5, -z1 + .08, x0 + 2.0, -z0 - .16, .02, 3), .004, .004, 'seal', RUBBER, .0015)
    for i, (a, b) in enumerate(((0, .95), (L - 1.0, L))):
        cabinet(k, x0 + a, x0 + b, 0, BENCH - .042, z0, z1 - .055, GRAPHITE)
        drawers(k, x0 + a + .012, x0 + b - .012, .092, ((.36, .20, .10, .10), (.20, .20, .18, .18))[i], z1 - .055, PANEL, ajar={2: .20} if i else ())
    a, b = x0 + .95, x1 - 1.0
    k.box((a, .20, z0), (b, .225, z1 - .42), 'graphite', GRAPHITE, only=['+z', '+y'])
    k.sheet(rect(a, .0, b, BENCH - .04), z0 + .04, 'graphite', GRAPHITE)
    k.cyl((a, .70, z0 + .10), (b, .70, z0 + .10), .024, 'alloy', DARK_ALLOY, n=12, caps=(False, False))
    case(k, a + .55, .226, z0 + .26, .56, .30, .34, SLATE, turn=.05)
    case(k, b - .60, .226, z0 + .25, .60, .22, .32, PANEL, turn=-.06)
    y = BENCH + .145
    k.prism_x([(BENCH, z0), (BENCH, z0 + .070), (BENCH + .018, z0 + .078), (y - .008, z0 + .052), (y, z0 + .044), (y, z0)], x0, x1, 'graphite', GRAPHITE)
    with k.frame((0, BENCH + .018, z0 + .078), (1, 0, 0), (0, y - .026 - BENCH, -.026)):
        for i in range(4):
            q = x0 + .5 + i * (L - 1.0) / 3
            outlet(k, q - .036, .055, .001, live=i % 2 == 0)
            outlet(k, q + .036, .055, .001, live=False)
    e = x0 + .25 + tools * 1.32
    with k.at(z=z0 + .042):
        board(k, x0 + .25, e, y + .02, 2.52, seed, tools)
    k.sheet(rect(e + .06, y + .02, x1, 2.52), z0 + .012, 'shell', SLATE)
    x = (e + x1) / 2
    swing(k, x - .30, 1.92, z0 + .46, .30, z0 + .012)
    monitor(k, x, 1.92, z0 + .47, min(1.25, x1 - e - .3), .70, 'JOB', tilt=.06, turn=-.08, seed=seed + 7)
    keyboard(k, x + .1, BENCH, z1 - .24)
    lamp_arm(k, x0 + 2.25, BENCH, z0 + .16)
    if seed % 2:
        test_set(k, x0 + 2.75, BENCH, z0 + .36)
    else:
        valve_block(k, x0 + 1.25, BENCH + .004, z1 - .34)
    cup(k, x1 - .45, BENCH, z1 - .30)
    stool(k, x0 + L * .48, z1 + .36, .4)
    k.block('bench', (x0, z0), (x1, z1), BENCH)


def keyboard(k, x, y, z):
    with k.lying(x, y, z):
        k.plate(cut(-.21, -.07, .21, .07, .006), .014, .014, 'graphite', GRAPHITE, .002)
        for j in range(4):
            for i in range(12):
                k.sheet(rect(-.198 + i * .0332, -.058 + j * .029, -.1690 + i * .0332, -.032 + j * .029), .0152, 'soft', SLATE)


def test_set(k, x, y, z):
    """Bench instrument: handles, a small display, knobs and leads."""
    k.cbox((x - .24, y + .02, z - .34), (x + .24, y + .30, z - .016), 'graphite', SLATE, .006)
    k.plate(rect(x - .245, y + .014, x + .245, y + .306), z, .016, 'shell', PANEL, .003)
    k.plate(rect(x - .215, y + .12, x + .03, y + .285), z + .002, .002, 'gloss', INK, .001)
    with k.at(x - .0925, y + .2025, z + .002):
        ui(k, .235, .155, 'LOAD', 4)
    for i in range(4):
        a, b = x + .075 + (i % 2) * .085, y + .235 - (i // 2) * .075
        k.lathe((a, b, z), (0, 0, 1), [(.022, 0), (.0165, .024), (0, .026)], 'graphite', GRAPHITE, n=12)
        k.sheet(rect(a - .0012, b + .004, a + .0012, b + .014), z + .0272, 'print', WHITE)
    for i in range(5):
        a = x - .20 + i * .06
        k.lathe((a, y + .065, z), (0, 0, 1), [(.014, 0), (.010, .006), (.008, .016)], 'steel', BRONZE if i % 3 == 0 else ALLOY, n=8)
    for s in (-1, 1):
        grip_y(k, x + s * .232, y + .06, y + .26, z, .034, .006)
        k.box((x + s * .19 - .02, y, z - .30), (x + s * .19 + .02, y + .02, z - .03), 'seal', RUBBER, skip=('-y',))
    for i, (dx, dz) in enumerate(((-.42, .20), (-.36, .26))):
        k.tube(spline([(x - .20 + i * .06, y + .065, z + .016), (x - .20 + i * .06, y + .060, z + .06), (x - .24, y + .012, z + .14), (x + dx, y + .010, z + dz)], 3), .004, 'seal', RUBBER if i else BRONZE, n=4)


def vice(k, x, y, z):
    with k.at(x, y, z):
        k.lathe((0, 0, 0), (0, 1, 0), [(.095, 0), (.095, .016), (.070, .024), (.062, .060)], 'graphite', IRON, n=16)
        k.cbox((-.055, .055, -.13), (.055, .115, .07), 'graphite', IRON, .008)
        k.cbox((-.080, .105, -.035), (.080, .185, .015), 'graphite', IRON, .010)
        k.cbox((-.080, .105, .085), (.080, .185, .130), 'graphite', IRON, .010)
        k.cbox((-.036, .062, .070), (.036, .108, .16), 'steel', ALLOY, .004)
        for a, b in ((.015, .027), (.073, .085)):
            k.box((-.078, .140, a), (.078, .184, b), 'steel', ALLOY)
        k.cyl((0, .085, .13), (0, .085, .205), .014, 'steel', ALLOY, n=12)
        k.cyl((-.10, .062, .192), (.09, .112, .192), .0065, 'steel', STEEL, n=10)
        # the bushing that is being worked on
        k.lathe((0, .150, .050), (0, 1, 0), [(.024, -.02), (.024, .052), (.034, .056), (.034, .068), (.018, .068), (.018, .02)], 'steel', BRONZE, n=14)


def lamp_arm(k, x, y, z):
    """Balanced work lamp."""
    p = [np.array(q, float) for q in ((x, y + .05, z), (x + .10, y + .52, z + .04), (x - .06, y + .86, z + .34), (x - .08, y + .80, z + .43))]
    k.cyl((x, y, z), (x, y + .05, z), .045, 'graphite', GRAPHITE, n=18)
    for a, b in zip(p, p[1:]):
        k.cyl(a, b, .010, 'alloy', ALLOY, n=12)
    for q in p[:3]:
        k.cyl(q - np.array([.016, 0, 0]), q + np.array([.016, 0, 0]), .022, 'graphite', GRAPHITE, n=12)
    with k.at(*p[3], rx=.28):
        k.cbox((-.15, -.012, -.03), (.15, .014, .05), 'graphite', GRAPHITE, .008)
        with below(k, -.0125, .01):
            k.sheet(rect(-.13, -.022, .13, .022), .001, 'lamp', dim(DAY, .7))
            k.light('area', (0, 0, .01), (0, 0, 1), DAY, 9, size=.26, size_y=.04, spread=math.radians(150))


def valve_block(k, x, y, z):
    """A manifold on the mat with its cover off."""
    with k.at(x, y, z, ry=-.35):
        k.cbox((-.12, .012, -.08), (.12, .115, .08), 'steel', ALLOY, .006)
        for i in range(3):
            a = -.075 + i * .075
            k.lathe((a, .115, -.02), (0, 1, 0), [(.026, 0), (.026, .012), (.020, .050 + .02 * (i == 1)), (.006, .054 + .02 * (i == 1))], 'steel', DARK_ALLOY if i != 1 else BRONZE, n=10)
            k.lathe((a, .060, .080), (0, 0, 1), [(.022, 0), (.022, .008), (.015, .008)], 'steel', DARK_ALLOY, n=10)
            with k.at(z=.0805):
                k.sheet(circle(a, .060, .015, 12), .009, 'void', INK)
        for a, b in corners(-.12, -.08, .12, .08, .016):
            k.cyl((a, .115, b), (a, .124, b), .008, 'steel', STEEL, n=6)
        k.box((-.10, 0, -.07), (-.06, .012, .07), 'soft', BRONZE); k.box((.06, 0, -.07), (.10, .012, .07), 'soft', BRONZE)


def tower(k, x0, x1, seed):
    """Automatic parts store: trays circulate inside, the one that was called
    lies in the lit window."""
    z0, z1, top = REAR, REAR + 1.02, 5.15
    a, b, u, v = x0 + .22, x1 - .62, .92, 1.62
    k.box((x0 + .006, .09, z0), (x1 - .006, top - .006, z1 - .03), 'graphite', INK, only=['+x', '-x', '+y'])
    k.box((x0 + .03, 0, z0), (x1 - .03, .09, z1 - .07), 'graphite', INK, only=['+z', '+x', '-x'])
    for x, s in ((x0, -1), (x1, 1)):
        with k.frame((x, 0, 0), (0, 0, -s), (0, 1, 0)):
            lo, hi = sorted((-s * z0, -s * (z1 - .034)))
            k.field([rect(lo, .09, hi, 2.35), rect(lo, 2.35, hi, top)], .001, .006, 'shell', PANEL, gap=.008, bevel=.003)
    window = cut(a, u, b, v, .035)
    joints = [.09, 2.35, 3.75, top]
    k.field([rect(x0, p, x1, q) for p, q in zip(joints, joints[1:])], z1, .030, 'shell', [PALE, PALE, PALE], gap=.010, bevel=.006,
            holes={0: [offset(window, -.022)], 1: [rect(x0 + .30, 2.62, x0 + .52, 3.52)], 2: [rect(x0 + .30, top - .50, x1 - .30, top - .22)]})
    k.sheet(rect(x0, .09, x1, top), z1 - .032, 'graphite', INK, [offset(window, -.03), rect(x0 + .29, 2.61, x0 + .53, 3.53), rect(x0 + .29, top - .51, x1 - .29, top - .21)])
    louvre(k, x0 + .30, top - .50, x1 - .30, top - .22, z1 - .006, pitch=.045, depth=.03, blade=.004)
    # sight glass on the stack of trays
    sunk(k, rect(x0 + .30, 2.62, x0 + .52, 3.52), z1 - .02, .22, 'graphite', GRAPHITE, ('graphite', INK))
    for i in range(7):
        y = 2.68 + i * .125
        k.box((x0 + .305, y, z1 - .20), (x0 + .515, y + .018, z1 - .06), 'alloy', ALLOY, only=['+z', '+y', '-y'])
        if i % 3 != 1:
            k.box((x0 + .33, y + .018, z1 - .18), (x0 + .33 + .05 * (1 + i % 3), y + .075, z1 - .08), 'shell', PANEL, only=['+z', '+y', '+x', '-x'])
    k.box((x0 + .302, 2.62, z1 - .05), (x0 + .306, 3.52, z1 - .035), 'lamp', dim(ICE, .4), only=['+x'])
    k.sheet(rect(x0 + .30, 2.62, x0 + .52, 3.52), z1 - .012, 'glass', (.02, .03, .035))
    # window with its lit chamber
    k.plate(offset(window, -.020), z1 + .012, .045, 'alloy', DARK_ALLOY, .004, [window])
    k.band(offset(window, .002), offset(window, .002), z1 + .008, z1 - .66, 'shell', PANEL)
    k.sheet(window, z1 - .66, 'shell', SLATE)
    with below(k, v - .002, z1 - .20):
        k.sheet(rect(a + .06, -.03, b - .06, .03), .001, 'lamp', dim(DAY, .7))
        k.light('area', ((a + b) / 2, 0, .012), (0, -.2, 1), DAY, 34, size=b - a - .14, size_y=.06, spread=math.radians(170))
    parts_tray(k, a + .03, b - .03, u + .075, z1 - .60, z1 + .05)
    # controls
    x = (b + x1) / 2 + .03
    monitor(k, x, 1.42, z1 + .030, .36, .46, 'STORE', seed=2, shell=False)
    k.box((x - .17, 1.22, z1), (x + .17, 1.62, z1 + .018), 'graphite', GRAPHITE, skip=('-z', '+z'))
    keypad(k, x, 1.02, z1, .30, .20, 3, 5, lit={(0, 2): GREEN})
    text(k, 'PARTS', .15, SLATE, x0 + .70, 3.28, z1)
    k.block('parts tower', (x0, z0), (x1, z1), top)


def parts_tray(k, x0, x1, y, z0, z1):
    """Pulled tray with cut foam and bright parts in it."""
    k.box((x0, y - .045, z0), (x1, y, z1), 'alloy', DARK_ALLOY, skip=('+y',))
    k.box((x0, y - .050, z1), (x1, y + .012, z1 + .010), 'alloy', ALLOY)
    n = 5
    with k.lying(0, y):
        o = rect(x0, -z1, x1, -z0)
        wells = [circle(x0 + (x1 - x0) * (i + .5) / n, -z1 + .20 + (j * .26), .074 if (i + j) % 3 else .056, 10) for i in range(n) for j in range(2)]
        k.sheet(o, 0, 'soft', CLOTH, wells)
        for c in wells:
            k.band(c, c, 0, -.03, 'soft', GRAPHITE)
            k.sheet(c, -.03, 'soft', GRAPHITE)
    for i in range(n):
        for j in range(2):
            if (i, j) == (3, 0):
                continue                          # this one is on the bench
            x, z = x0 + (x1 - x0) * (i + .5) / n, z1 - .20 - j * .26
            r = .060 if (i + j) % 3 else .044
            h = (.05, .075, .035)[(i * 2 + j) % 3]
            k.lathe((x, y - .03, z), (0, 1, 0), [(r, 0), (r, h * .8), (r * .62, h * .8), (r * .62, h + .03), (r * .3, h + .02)], 'steel', (ALLOY, STEEL, BRONZE)[(i + j) % 3], n=8)


def store(k, x0, x1, seed):
    """Drawer cabinet beside the tower, small sizes on top."""
    z0, z1, top = REAR, REAR + .72, 1.62
    cabinet(k, x0, x1, 0, top, z0, z1, SLATE)
    n = max(2, round((x1 - x0) / 1.05))
    sizes = [.32, .28, .23, .18, .15]
    f = (top - .10) / sum(sizes)
    for i, (p, q) in enumerate(split(x0 + .008, x1 - .008, [1] * n)):
        k.box((p - .004, .09, z1 - .02), (p + .004, top - .012, z1 - .006), 'graphite', INK, only=['+z'])
        drawers(k, p + .004, q - .004, .092, [s * f for s in sizes], z1, PANEL if i % 2 else PALE, ajar={3: .22} if i == 1 else ())
    top_plate(k, x0 - .01, x1 + .01, top + .034, z0, z1 + .02, .034, GRAPHITE)
    case(k, x0 + .50, top + .035, z0 + .36, .62, .26, .42, SLATE, turn=.06)
    case(k, x0 + .52, top + .296, z0 + .35, .52, .16, .36, PANEL, turn=-.05)
    # rack for sleeves and seals over it
    zb = z0 + .03
    k.plate(rect(x0 + .02, 1.98, x1 - .02, 2.62), zb, .028, 'shell', SLATE, .004)
    for j in range(2):
        for i in range(5):
            x, y = x0 + .24 + (x1 - x0 - .48) * i / 4, 2.54 - j * .32
            R = .120 - .008 * ((i * 3 + j) % 4)
            k.cyl((x, y, zb), (x, y, zb + .10), .006, 'steel', ALLOY, n=6, caps=(False, True))
            for m in range(1):
                k.lathe((x, y - R + .012, zb + .014 + m * .034), (0, 0, 1), [(R, 0), (R, .030), (R - .018, .030), (R - .018, 0)], 'seal' if (i + j) % 2 else 'steel', RUBBER if (i + j) % 2 else (ALLOY if i % 3 else BRONZE), n=12)
    k.block('parts store', (x0, z0), (x1, z1), top)


def job(k, x, z, seed):
    """An actuator on the assembly stand, one end opened, leads to a tester."""
    with k.at(x, 0, z, ry=.16):
        L, W, y = 2.5, .78, .74
        # stand: a frame on castors with a slotted table
        for a in (-1, 1):
            for b in (-1, 1):
                castor(k, a * (L / 2 - .22), b * (W / 2 - .08), .080, turn=.5 * a + b, top=.22)
                k.rhs((a * (L / 2 - .22), .22, b * (W / 2 - .05)), (a * (L / 2 - .22), y - .09, b * (W / 2 - .05)), .07, .07, 'graphite', GRAPHITE, up=(1, 0, 0), caps=(True, False))
            k.rhs((a * (L / 2 - .22), .30, -W / 2 + .08), (a * (L / 2 - .22), .30, W / 2 - .08), .05, .08, 'graphite', GRAPHITE)
        for b in (-1, 1):
            k.rhs((-L / 2 + .25, .30, b * (W / 2 - .05)), (L / 2 - .25, .30, b * (W / 2 - .05)), .05, .08, 'graphite', GRAPHITE)
        k.box((-L / 2 + .25, .340, -W / 2 + .05), (L / 2 - .25, .352, W / 2 - .05), 'alloy', DARK_ALLOY)
        k.cbox((-L / 2, y - .09, -W / 2), (L / 2, y, W / 2), 'shell', PANEL, .008)
        with k.lying(0, y):
            for i in range(5):
                v = -W / 2 + .11 + i * (W - .22) / 4
                k.box((-L / 2 + .03, v - .008, .0002), (L / 2 - .03, v + .008, .0012), 'void', INK, only=['+z'])
        case(k, -.55, .353, 0, .70, .22, .46, SLATE)
        case(k, .35, .353, .02, .50, .16, .40, PANEL, turn=.08)
        actuator(k, y)
        with k.frame((L / 2, 0, 0), (0, 0, -1), (0, 1, 0)):
            grip(k, -W / 2 + .06, W / 2 - .06, y - .045, 0, .10, .014)
    trolley(k, x - 1.95, z + .55, -.5, seed=seed)
    k.block('assembly stand', (x - 1.35, z - .75), (x + 1.35, z + .75), 1.2)


def actuator(k, y):
    """Door actuator, 2 m long, in two clamps."""
    c = y + .30
    r = .125
    for x in (-.62, .42):
        k.cbox((x - .05, y, -.17), (x + .05, y + .15, .17), 'alloy', DARK_ALLOY, .006)
        k.lathe((x - .030, c, 0), (1, 0, 0), [(r, 0), (r + .034, .002), (r + .034, .060)], 'alloy', ALLOY, n=20)
        for s in (-1, 1):
            k.cbox((x - .028, y + .14, s * (r + .055) - .022), (x + .028, c + .04, s * (r + .055) + .022), 'alloy', DARK_ALLOY, .004)
            k.cyl((x, c + .04, s * (r + .055)), (x, c + .058, s * (r + .055)), .014, 'steel', STEEL, n=6)
    prof = [(0, -.98), (.074, -.98), (.074, -.90), (r + .016, -.90), (r + .016, -.850), (r, -.848), (r, .60), (r + .018, .602), (r + .018, .665), (.062, .722)]
    k.lathe((0, c, 0), (1, 0, 0), prof, 'shell', PALE, n=18)
    k.lathe((0, c, 0), (1, 0, 0), [(r + .0015, -.40), (r + .0015, -.05)], 'shell', SLATE, n=18)
    k.cyl((.70, c, 0), (1.06, c, 0), .048, 'steel', STEEL, n=16)
    k.lathe((1.04, c, 0), (1, 0, 0), [(.050, 0), (.062, .004), (.062, .056), (.045, .062)], 'steel', DARK_ALLOY, n=14)
    k.cyl((1.16, c, -.055), (1.16, c, .055), .072, 'steel', DARK_ALLOY, n=20)
    k.cyl((1.16, c, -.0575), (1.16, c, .0575), .036, 'alloy', BRONZE, n=12)
    hexes(k, (.672, c, 0), (1, 0, 0), .110, 6, .010)
    hexes(k, (-.900, c, 0), (-1, 0, 0), .112, 6, .010)
    # drive motor on top and its harness
    k.cbox((-.30, c + r - .01, -.055), (.02, c + r + .035, .055), 'alloy', DARK_ALLOY, .006)
    k.lathe((-.34, c + r + .092, 0), (1, 0, 0), [(0, 0), (.056, 0), (.058, .30), (.050, .34), (0, .34)], 'graphite', GRAPHITE, n=14)
    for i in range(4):
        k.lathe((-.30 + i * .062, c + r + .092, 0), (1, 0, 0), [(.058, 0), (.067, .004), (.058, .022)], 'graphite', GRAPHITE, n=12)
    for s, col in ((-1, RUBBER), (1, BRONZE)):
        k.tube(spline([(-.34, c + r + .09 + s * .02, .02 * s), (-.44, c + r + .10, .04 * s), (-.62, c + .10, .20 + .03 * s), (-.95, y + .03, .28 + .03 * s), (-1.22, y + .01, .30 + .02 * s), (-1.30, y - .16, .33), (-1.34, .5, .36)], 2), .010, 'seal', col, n=6)


def crane(k, x, H):
    """Slewing jib on the pier between the two halves: column, tapered arm,
    trolley and hoist over the assembly stand."""
    z = REAR + .30
    y = 4.10
    k.cbox((x - .13, 0, REAR - .02), (x + .13, H, z - .16), 'graphite', GRAPHITE, .012, skip=('-z', '+y', '-y'))
    for q in (y - .55, y + .32):
        k.cbox((x - .17, q - .07, REAR), (x + .17, q + .07, z + .10), 'graphite', IRON, .012)
    k.cyl((x, y - .52, z), (x, y + .40, z), .085, 'steel', DARK_ALLOY, n=16)
    a = -math.radians(24)
    with k.at(x, y, z, ry=a - math.pi / 2 + math.radians(62)):
        # the arm runs along local X
        L = 3.9
        k.mesh([(.0, -.02, -.07), (L, .10, -.045), (L, .20, -.045), (0, .26, -.07), (.0, -.02, .07), (L, .10, .045), (L, .20, .045), (0, .26, .07)],
               [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3)], 'shell', PALE)
        k.cbox((-.13, -.10, -.12), (.16, .32, .12), 'graphite', GRAPHITE, .012)
        k.rhs((.2, -.03, 0), (L - .04, .070, 0), .11, .035, 'steel', DARK_ALLOY)
        t = 2.95
        k.cbox((t - .16, -.14, -.095), (t + .16, .02, .095), 'graphite', GRAPHITE, .010)
        for s in (-1, 1):
            for q in (-.09, .09):
                k.cyl((t + q, .035, s * .06), (t + q, .035, s * .10), .040, 'steel', ALLOY, n=12)
        k.cbox((t - .20, -.34, -.10), (t + .20, -.14, .10), 'shell', SLATE, .014)
        k.sheet(rect(t - .10, -.27, t + .10, -.21), .1012, 'print', PALE)
        text(k, '250', .05, INK, t, -.258, .1012, 'c')
        for s in (-1, 1):
            k.cyl((t + s * .05, -.34, 0), (t + s * .012, -1.42, 0), .0045, 'steel', ALLOY, n=8, caps=(False, False))
        k.cbox((t - .05, -1.56, -.035), (t + .05, -1.41, .035), 'graphite', GRAPHITE, .010)
        hook(k, t, -1.56, 0)
        k.tube(hang((t - .20, -.24, .06), (.15, .02, .14), .38, 10), .009, 'seal', RUBBER, n=6)
