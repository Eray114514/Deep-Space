"""Component bays: one large part of a ship on its cradle under the bridge
crane, coupled to a test rack.

  thruster   a main engine: tube wall nozzle, chamber, two pumps, thrust ring
  gyro       a reaction wheel with the front of its casing taken off
"""
from bay_parts import *

REAR = BACK + .05


def build(k, w, h, seed=0, mirror=False):
    H = h - SILL
    with k.at(mirror='x' if mirror else None):
        shell(k, w, H, seed)
        if seed == 0:
            with k.at(*ENGINE[0], ry=ENGINE[1], scale=ENGINE[2]):
                thruster_cradle(k)
                with k.at(-2.0, AXIS, 0):
                    thruster(k)
            hoist = at_engine((2.55, 0, 0))
            bridge(k, w, H, hoist[2], hoist[0], -1.02)
            slings(k, (hoist[0], 5.38 - 1.02 - .20, hoist[2]))
            with k.at(-w + 1.65, 0, -3.10, scale=1.3):
                spare_nozzle(k)
            platform(k, -1.75, 2.15, -4.72, -3.55, 1.20)
            rack(k, 3.75, -2.75, -.42, seed)
            umbilicals(k)
            shelf(k, 5.20, w - .30, 0)
            wall_display(k, .15, 3.02, 2.7, 1.5, 'THRUST CHAMBER', seed)
            gas_panel(k, -4.55, seed)
        else:
            with k.at(-1.2, 0, -2.0, ry=math.radians(-19)):
                gyro_stand(k)
                gyro(k, GYRO)
            with k.at(2.35, 0, -2.35, ry=math.radians(24)):
                gyro_cover(k)
            bridge(k, w, H, -2.2, 2.0, -2.05)
            rack(k, -5.2, -2.7, .45, seed)
            tracker(k, -3.75, -.75)
            shelf(k, 4.75, w - .30, 1)
            wall_display(k, -3.9, 2.95, 2.4, 1.35, 'WHEEL 3', seed)
            gas_panel(k, 1.1, seed)
            for i, (a, b) in enumerate((((-4.95, .30, -2.40), (-2.15, .62, -2.2)), ((-4.90, .22, -2.40), (-2.05, .55, -2.0)))):
                k.tube(spline([a, (a[0] + .30, .10, a[2] + .35), (a[0] + .9, .034, a[2] + .55 + i * .12), (b[0] - .7, .034, b[2] + .55 - i * .1), (b[0] - .2, .15, b[2] + .25), b], 3), .026, 'seal', RUBBER if i else GRAPHITE, n=8)


ENGINE = (-.75, 0, -2.10), math.radians(17), 1.3      # place, turn and scale of the engine on its cradle


def at_engine(p):
    """A point of the engine in the frame of the bay."""
    (x, y, z), a, s = ENGINE
    q = np.array([p[0] - 2.0, p[1] + AXIS, p[2]]) * s
    return np.array([x + q[0] * math.cos(a) + q[2] * math.sin(a), y + q[1], z - q[0] * math.sin(a) + q[2] * math.cos(a)])


def slings(k, top):
    """Two pairs of slings from the hook to the lifting eyes."""
    for p in ((3.155, .74, .22), (3.155, .74, -.22), (2.03, .47, .12), (2.03, .47, -.12)):
        q = at_engine(p)
        k.cyl(top, tuple(q), .016, 'soft', SLATE, n=8, caps=(False, False))
        k.cyl(tuple(q + (0, -.05, 0)), tuple(q + (0, .07, 0)), .034, 'steel', ALLOY, n=10)


def platform(k, x0, x1, z0, z1, y):
    """Access platform behind the part: grating, steps at the right, rails."""
    k.prism_x([(y - .12, z1 - .05), (y - .12, z1), (y, z1), (y, z1 - .05)], x0, x1, 'shell', PANEL, caps=True)
    k.prism_x([(y - .12, z0), (y - .12, z0 + .05), (y, z0 + .05), (y, z0)], x0, x1, 'shell', PANEL, caps=True)
    k.box((x0, y - .035, z0 + .05), (x1, y - .008, z1 - .05), 'tread', DARK_ALLOY, only=['+y', '-y'])
    for x in (x0, x1 - .05):
        k.box((x, y - .12, z0 + .05), (x + .05, y, z1 - .05), 'shell', PANEL, only=['+x', '-x', '+y'])
        for z in (z0 + .04, z1 - .04):
            k.rhs((x + .025, .02, z), (x + .025, y - .12, z), .06, .06, 'graphite', GRAPHITE, up=(1, 0, 0), caps=(False, False))
            k.box((x - .03, 0, z - .06), (x + .08, .02, z + .06), 'graphite', GRAPHITE, skip=('-y',))
    k.cyl((x0 + .05, .15, z1 - .05), (x1 - .05, y - .18, z1 - .05), .014, 'steel', DARK_ALLOY, n=6, caps=(False, False))
    n = 4
    for i in range(n):
        a = x1 + .28 * (n - 1 - i) + .02
        k.box((a, y * (i + 1) / (n + 1) - .035, z0 + .12), (a + .27, y * (i + 1) / (n + 1), z1 - .12), 'tread', DARK_ALLOY)
    for z in (z0 + .10, z1 - .12):
        k.prism([(x1 + 1.18, 0), (x1 + 1.18, .10), (x1 + .02, y), (x1 + .02, y - .24), (x1 + .92, 0)], z, z + .02, 'shell', PANEL)
    # rails at the front, the rear and the closed end, open towards the steps
    for a, b, m in (((x0 + .03, z1 - .03), (x1 - .03, z1 - .03), 3), ((x0 + .03, z0 + .03), (x0 + .03, z1 - .03), 1)):
        for i in range(m + 1):
            if m == 1 and i == 1:
                continue                          # the corner post stands already
            q = [a[j] + (b[j] - a[j]) * i / m for j in (0, 1)]
            k.box((q[0] - .02, y, q[1] - .02), (q[0] + .02, y + 1.08, q[1] + .02), 'graphite', GRAPHITE, only=['+x', '-x', '+z', '-z'])
        for v, rr in ((1.10, .021), (.60, .011)):
            k.cyl((a[0], y + v, a[1]), (b[0], y + v, b[1]), rr, 'alloy', ALLOY if v > 1 else DARK_ALLOY, n=10)
    k.block('platform', (x0, z0), (x1 + 1.2, z1), y)


def shell(k, w, H, seed):
    floor(k, w, 6, DECK, ramps=[(-3.4, 1.4)] if seed == 0 else [(-3.0, 1.8)])
    skirting(k, -w, w)
    wall(k, -w, w, [.12, 2.02, 3.92, H], [(4, 5, 4), (4, 5, 4), (1, 1)], [[SLATE], [SLATE], [SLATE]])
    lining(k, w)
    # mains along the wall, with a drop to the gas panel
    z = REAR + .18
    for y, r, col in ((4.42, .105, PANEL), (4.74, .070, DARK_ALLOY), (4.94, .045, BRONZE)):
        k.cyl((-w + .05, y, z), (w - .05, y, z), r, 'shell' if col is PANEL else 'alloy', col, n=16, caps=(False, False))
    for x in np.linspace(-w + 1.1, w - 1.1, 6):
        k.box((x - .03, 4.22, REAR), (x + .03, 5.06, REAR + .06), 'graphite', GRAPHITE, skip=('-z',))
        for y, r in ((4.42, .105), (4.74, .070), (4.94, .045)):
            q = r + .008
            k.prism([(x - .022, y - q), (x + .022, y - q), (x + .022, y + q), (x - .022, y + q)], z - q, z + q, 'graphite', IRON_PALE)
    for x in (-w * .5, w * .42):
        flange(k, (x, 4.42, z), (1, 0, 0), .105, 8)
    light_bar(k, -w + 1.4, -.5, 6.15, -.95, 520, H, up=.35)
    light_bar(k, .5, w - 1.4, 6.15, -.95, 520, H, up=.35)


# ---- crane and its runway

def bridge(k, w, H, z, x, yb):
    """Box girder on two runway beams, trolley at x with its hoist and a
    spreader beam over the part."""
    y = 5.38
    for s in (-1, 1):
        a, b = sorted((s * (w - .02), s * (w - .26)))
        k.box((a, y - .52, BACK + .1), (b, y - .24, -.35), 'graphite', IRON, skip=('-z',))
        k.box((s * (w - .14) - .03, y - .24, BACK + .1), (s * (w - .14) + .03, y - .20, -.35), 'steel', ALLOY, skip=('-z', '-y'))
        for q in (-4.0, -2.4, -.8):
            k.box((a, y - .74, q - .02), (b, y - .52, q + .02), 'graphite', IRON, skip=('+y',))
        # end carriage
        k.cbox((s * (w - .14) - .13, y - .16, z - .62), (s * (w - .14) + .11, y + .10, z + .62), 'graphite', GRAPHITE, .012)
        for q in (-.44, .44):
            k.cyl((s * (w - .14) - .035, y - .115, z + q), (s * (w - .14) + .035, y - .115, z + q), .085, 'steel', ALLOY, n=12)
        k.lathe((s * (w - .14) - s * .13, y - .02, z + .30), (-s, 0, 0), [(.085, 0), (.085, .18), (.070, .18), (.070, .30), (0, .31)], 'graphite', IRON_PALE, n=12)
    L = w - .28
    s = [(y - .10, -.15), (y - .06, -.19), (y + .34, -.19), (y + .38, -.15), (y + .38, .15), (y + .34, .19), (y - .06, .19), (y - .10, .15)]
    k.prism_x([(a, b + z) for a, b in s], -L, L, 'shell', PALE)
    k.box((-L, y - .125, z - .17), (L, y - .10, z + .17), 'steel', DARK_ALLOY, skip=('+y',))
    with k.at(z=z + .19):
        text(k, 'SWL 6 T', .19, SLATE, -.4, y + .055, .001)
        for q in (-L * .62, L * .62):
            k.box((q - .006, y - .055, 0), (q + .006, y + .335, .003), 'graphite', INK, only=['+z', '+x', '-x'])
    # trolley, hoist drum, ropes
    with k.at(x, y, z):
        k.cbox((-.42, -.34, -.34), (.42, -.14, .34), 'graphite', GRAPHITE, .014)
        for a in (-.28, .28):
            for b in (-1, 1):
                k.cyl((a, -.155, b * .205), (a, -.155, b * .245), .060, 'steel', ALLOY, n=14)
        k.lathe((-.34, -.45, 0), (1, 0, 0), [(0, 0), (.165, 0), (.165, .03), (.120, .032), (.120, .50), (.165, .502), (.165, .53)], 'steel', DARK_ALLOY, n=16)
        k.cbox((.19, -.58, -.15), (.52, -.30, .15), 'shell', SLATE, .012)
        for a in (-.10, .06):
            k.cyl((a, -.55, .11), (a * .6, yb + .22, .02), .007, 'steel', ALLOY, n=6, caps=(False, False))
        k.cbox((-.09, yb + .02, -.05), (.09, yb + .26, .05), 'graphite', GRAPHITE, .012)
        k.lathe((0, yb + .15, -.056), (0, 0, 1), [(0, 0), (.085, 0), (.085, .112), (0, .112)], 'graphite', IRON_PALE, n=14)
        hook(k, 0, yb + .02, 0, 1.5)
        k.block('hoist', (-.2, -.2), (.2, .2), yb)


# ---- the main engine; its axis is X, the nozzle opens towards -X

AXIS = 1.62


def _bell(x):
    """Contour of the nozzle, x from the exit to the throat at 1.28."""
    t = max(0.0, 1 - x / 1.28)
    return .205 + .565 * t ** .62


def nozzle(k, flutes=52, bands=3, inner=22):
    """Tube wall nozzle: every second point of the ring lies lower, so that
    the wall is built of tubes."""
    xs = [0, .20, .48, .82, 1.08, 1.28]
    tones = (DARK_ALLOY, DARK_ALLOY, HEAT[0], HEAT[1], HEAT[3])
    n = flutes * 2
    t = np.arange(n) * TAU / n
    pts = []
    for x in xs:
        r = _bell(x) + np.where(np.arange(n) % 2, -.012 - .008 * _bell(x), .004)
        pts.append(np.stack([np.full(n, x), r * np.cos(t), r * np.sin(t)], 1))
    k.mesh(np.concatenate(pts), [(a * n + i, a * n + (i + 1) % n, (a + 1) * n + (i + 1) % n, (a + 1) * n + i) for a in range(len(xs) - 1) for i in range(n)],
           'alloy', [tones[a] for a in range(len(xs) - 1) for i in range(n)])
    if inner:
        k.lathe((0, 0, 0), (1, 0, 0), [(_bell(x) - .030, x) for x in xs[::-1]], 'steel', DARK_ALLOY, n=inner, cols=[(.10, .085, .075), (.10, .088, .080), (.12, .11, .10), DARK_ALLOY, DARK_ALLOY])
    # exit manifold and stiffening bands
    k.lathe((0, 0, 0), (1, 0, 0), [(_bell(0) - .030, 0), (_bell(0) - .010, -.030), (_bell(0) + .035, -.030), (_bell(0) + .055, .010), (_bell(0) + .040, .050), (_bell(.05), .056)], 'alloy', ALLOY, n=30)
    for x in (.34, .66, .94)[:bands]:
        r = _bell(x) + .004
        k.lathe((x - .022, 0, 0), (1, 0, 0), [(r, 0), (r + .030, .005), (r + .030, .040), (r - .010, .044)], 'alloy', ALLOY, n=28)


COUPLINGS = [(.17, .12, .036), (.17, -.12, .036), (-.05, .19, .026), (-.05, -.02, .026), (-.20, .08, .050)]    # y, z, radius on the coupling plate
HEAT = [(.180, .160, .150), (.230, .165, .110), (.270, .170, .085), (.200, .130, .120)]


def pump(k, x, y, z, s=1.0, col=ALLOY):
    """Turbopump: inlet, two volutes, turbine can. Its axis is X."""
    prof = [(.105, 0), (.105, .022), (.082, .024), (.082, .10), (.150, .13), (.172, .17), (.172, .23), (.150, .27), (.110, .30), (.110, .36),
            (.160, .39), (.180, .43), (.180, .50), (.160, .54), (.120, .56), (.120, .60), (.150, .60), (.150, .622), (.128, .624), (.128, .80), (.090, .86), (0, .86)]
    k.lathe((x, y, z), (1, 0, 0), [(r * s, q * s) for r, q in prof], 'steel', col, n=16,
            cols=[DARK_ALLOY] * 3 + [col] * 5 + [DARK_ALLOY] + [col] * 5 + [DARK_ALLOY] * 3 + [HEAT[1]] * 4)
    hexes(k, (x + .622 * s, y, z), (1, 0, 0), .138 * s, 8, .009, col=ALLOY)


def thruster(k):
    nozzle(k)
    # chamber, its jacket and manifolds
    k.lathe((0, 0, 0), (1, 0, 0), [(.205, 1.26), (.215, 1.30), (.330, 1.52), (.345, 1.58), (.345, 1.98), (.455, 1.98), (.455, 2.030), (.455, 2.036), (.455, 2.088), (.350, 2.090), (.300, 2.20), (.180, 2.27), (.180, 2.34), (.230, 2.34), (.230, 2.40), (0, 2.40)],
            'steel', ALLOY, n=26, cols=[HEAT[3], HEAT[2], HEAT[1], DARK_ALLOY, ALLOY, ALLOY, INK, ALLOY, ALLOY, ALLOY, ALLOY, DARK_ALLOY, ALLOY, ALLOY, ALLOY])
    hexes(k, (2.088, 0, 0), (1, 0, 0), .405, 20, .015, col=STEEL)
    for x, R, r in ((1.30, .285, .048), (1.60, .375, .036)):
        k.tube([(x, R * math.cos(a), R * math.sin(a)) for a in np.linspace(0, TAU, 23)], r, 'alloy', ALLOY, n=8, caps=(False, False))
    # insulation blanket with its lacing on the chamber
    k.lathe((1.66, 0, 0), (1, 0, 0), [(.346, 0), (.366, .008), (.366, .26), (.346, .268)], 'soft', (.30, .29, .27), n=26)
    for q in (.05, .13, .21):
        k.lathe((1.66 + q, 0, 0), (1, 0, 0), [(.366, 0), (.370, .001), (.370, .018), (.366, .019)], 'alloy', ALLOY, n=26)
    # pumps in front of the chamber, one over the other
    pump(k, 1.30, .43, .36, 1.0, ALLOY)
    pump(k, 1.42, -.40, .38, .86, STEEL)
    # high pressure lines: pump to dome, pump to exit manifold, turbine cross-over
    pipe(k, [(1.73, .43, .53), (1.73, .43, .66), (2.52, .43, .66), (2.52, .10, .30), (2.30, .06, .12)], .050, ALLOY, 'steel', bend=.12, n=12, steps=3)
    a = math.radians(24)
    near = [(1.50, .43, .54), (1.42, .40, .60), (1.22, .30, .56)]
    near += [(x, (_bell(x) + .075) * math.sin(a), (_bell(x) + .075) * math.cos(a)) for x in (.94, .66, .34, .10)] + [(.01, (_bell(0) + .02) * math.sin(a), (_bell(0) + .02) * math.cos(a))]
    k.tube(spline(near, 2), .032, 'steel', ALLOY, n=10, caps=(False, False))
    pipe(k, [(1.80, -.40, .52), (1.80, -.40, .62), (1.80, -.12, .62), (1.95, -.05, .44)], .046, DARK_ALLOY, 'steel', bend=.09, n=12, steps=3)
    pipe(k, [(2.17, .43, .36), (2.30, .43, .36), (2.30, -.40, .40), (2.16, -.40, .38)], .062, HEAT[1], 'alloy', bend=.12, n=12, steps=3)
    flange(k, (1.98, .43, .66), (1, 0, 0), .050, 6)
    flange(k, (2.30, .02, .385), (0, 1, 0), .062, 6)
    # bellows on the inlets
    for (x, y, z), r in (((1.30, .43, .36), .085), ((1.42, -.40, .38), .074)):
        k.lathe((x, y, z), (-1, 0, 0), [(r + .02, 0), (r + .02, .02)] + [(r + (.014 if i % 2 else 0), .024 + i * .017) for i in range(7)] + [(r + .03, .145), (r + .03, .172)], 'steel', ALLOY, n=16)
        k.lathe((x - .172, y, z), (-1, 0, 0), [(r + .032, 0), (r + .026, .022), (0, .026)], 'shell', OCHRE if y > 0 else PANEL, n=16)
    # thrust ring, carried by eight struts
    R = .74
    k.lathe((3.06, 0, 0), (1, 0, 0), [(R - .11, 0), (R + .02, 0), (R + .02, .055), (R - .02, .060), (R - .02, .130), (R + .02, .135), (R + .02, .19), (R - .11, .19), (R - .11, 0)], 'alloy', DARK_ALLOY, n=34)
    hexes(k, (3.25, 0, 0), (1, 0, 0), R - .055, 20, .015)
    # coupling plate in the ring, where the supplies of the ship arrive
    k.lathe((3.16, 0, 0), (1, 0, 0), [(0, 0), (.36, 0), (.36, .05), (.345, .06), (0, .06)], 'steel', DARK_ALLOY, n=24)
    for a in (90, 210, 330):
        c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
        k.rhs((3.18, .34 * c, .34 * s), (3.18, .65 * c, .65 * s), .05, .09, 'steel', DARK_ALLOY, caps=(False, False))
    for y, z, q in COUPLINGS:
        k.lathe((3.22, y, z), (1, 0, 0), [(q * 1.9, 0), (q * 1.9, .02), (q * 1.4, .022), (q * 1.4, .08), (q, .085)], 'steel', BRONZE if y > 0 else ALLOY, n=14)
    for i in range(8):
        a = TAU * (i + .5) / 8
        b = TAU * ((i + 1) // 2 + 0.0) / 4
        k.cyl((2.37, .20 * math.cos(b), .20 * math.sin(b)), (3.10, (R - .07) * math.cos(a), (R - .07) * math.sin(a)), .030, 'steel', ALLOY, n=10, caps=(False, False))
    # controller on the ring and its harness
    k.cbox((2.60, -.26, .52), (3.02, .20, .70), 'shell', PALE, .012)
    k.box((2.64, -.22, .70), (2.98, .16, .706), 'graphite', SLATE, skip=('-z',))
    screws(k, corners(2.64, -.22, 2.98, .16, .025), .706, .009)
    for i in range(4):
        x = 2.66 + i * .10
        k.lathe((x, -.26, .61), (0, -1, 0), [(.030, 0), (.030, .035), (.020, .070)], 'steel', BRONZE if i % 2 else ALLOY, n=10)
        k.tube(spline([(x, -.32, .61), (x - .02, -.44, .60 + .01 * i), (x - .30 - .05 * i, -.58 + .015 * i, .46), (1.95 - i * .20, -.56 + .02 * i, .36 + .02 * i)], 3), .013, 'seal', RUBBER, n=6)
    # gimbal actuators to the middle band of the nozzle
    for a in (math.radians(118), math.radians(28)):
        c, s = math.cos(a), math.sin(a)
        p, q = np.array([3.06, (R - .02) * c, (R - .02) * s]), np.array([.68, (_bell(.66) + .10) * c, (_bell(.66) + .10) * s])
        d = (q - p) / np.linalg.norm(q - p)
        k.lathe(p, d, [(0, 0), (.040, 0), (.040, .10), (.062, .11), (.062, 1.05), (.050, 1.08), (.028, 1.10)], 'shell', SLATE, n=14, cols=[ALLOY, ALLOY, SLATE, SLATE, ALLOY, ALLOY])
        k.cyl(p + d * 1.08, q - d * .05, .024, 'steel', STEEL, n=12, caps=(False, False))
        k.cyl(q - np.array([0, -s * .05, c * .05]), q + np.array([0, -s * .05, c * .05]), .050, 'steel', DARK_ALLOY, n=12)
        r = _bell(.66)
        k.rhs((.68, r * c, r * s), tuple(q), .07, .08, 'steel', DARK_ALLOY)


def thruster_cradle(k):
    """Rolling cradle: two box beams, a roller saddle under the thrust ring, a
    padded one under the chamber."""
    x0, x1, zb = -.95, 1.55, .60
    for s in (-1, 1):
        k.cbox((x0, .30, s * zb - .07), (x1, .48, s * zb + .07), 'shell', PANEL, .010)
        for x in (x0 + .22, x1 - .22):
            castor(k, x, s * (zb + .02), .125, turn=.5 + s * .4 + x, top=.30)
        for x in (x0 + .55, x1 - .55):
            # jack, run down to the floor
            k.cbox((x - .05, .22, s * (zb + .07) - (.0 if s > 0 else .10)), (x + .05, .52, s * (zb + .07) + (.10 if s > 0 else 0)), 'graphite', GRAPHITE, .006)
            foot(k, x, s * (zb + .12), .24, .075)
            k.cyl((x, .52, s * (zb + .12)), (x, .58, s * (zb + .12)), .018, 'steel', ALLOY, n=8)
    for x in (x0 + .07, .30, x1 - .07):
        k.box((x - .07, .32, -zb), (x + .07, .46, zb), 'graphite', IRON, skip=('+z', '-z'))
    # saddle under the ring (engine x 3.155 = cradle x 1.155)
    x, R = 1.155, .765
    for s in (-1, 1):
        d = .035
        o = [(.10, .46), (.66, .46), (.66, .66), (.52, AXIS - .46), (.36, AXIS - .60), (.10, .66)]
        with k.frame((x + s * .10, 0, 0), (0, 0, -s), (0, 1, 0)):
            for m in (1, -1):
                k.plate(o if m > 0 else flipped(o), .018, .036, 'shell', PANEL, .005, edge=('graphite', GRAPHITE))
    for a in (-34, 34):
        t = math.radians(a)
        c = (AXIS - (R + .055) * math.cos(t), (R + .055) * math.sin(t))
        k.cyl((x - .085, c[0], c[1]), (x + .085, c[0], c[1]), .055, 'seal', RUBBER, n=14)
        k.cyl((x - .13, c[0], c[1]), (x + .13, c[0], c[1]), .022, 'steel', ALLOY, n=10)
    # saddle under the chamber (engine x 1.80 = cradle x -.20)
    x = -.20
    k.cbox((x - .09, .46, -.34), (x + .09, .62, .34), 'graphite', IRON, .008)
    for s in (-1, 1):
        k.rhs((x, .60, s * .22), (x, AXIS - .40, s * .17), .10, .10, 'graphite', GRAPHITE, up=(1, 0, 0))
    o = [(.40 * math.cos(t), AXIS + .40 * math.sin(t)) for t in np.linspace(math.radians(222), math.radians(318), 9)]
    i = [(.372 * math.cos(t), AXIS + .372 * math.sin(t)) for t in np.linspace(math.radians(318), math.radians(222), 9)]
    with k.frame((x + .06, 0, 0), (0, 0, -1), (0, 1, 0)):
        k.plate(o + i, 0, .12, 'seal', RUBBER, 0)
    # drawbar and a control box on the frame
    k.tube([(x1, .39, -.30), (x1 + .42, .39, 0), (x1, .39, .30)], .026, 'alloy', DARK_ALLOY, n=10, bend=.12, steps=3)
    k.cbox((.35, .50, zb - .10), (.75, .74, zb + .08), 'graphite', SLATE, .008)
    monitor(k, .55, .64, zb + .086, .20, .13, 'CRADLE', seed=5, shell=False)
    k.block('engine', (-2.05, -.85), (1.6, .85), 2.4)


def spare_nozzle(k):
    """A second nozzle on a round stand, exit down, throat capped."""
    k.lathe((0, 0, 0), (0, 1, 0), [(.90, 0), (.90, .10), (.88, .115), (0, .115)], 'graphite', IRON, n=28)
    with k.at(0, .16, 0):
        with k.frame((0, 0, 0), (0, 1, 0), (0, 0, -1)):
            nozzle(k, 34, 2, 0)
            k.lathe((1.27, 0, 0), (1, 0, 0), [(.225, 0), (.300, .004), (.300, .045), (.225, .048), (.225, .09), (0, .095)], 'shell', PANEL, n=20, cols=[ALLOY, ALLOY, ALLOY, PANEL, PANEL])
    k.block('spare nozzle', (-.9, -.9), (.9, .9), 1.5)


# ---- the reaction wheel; axis Z, open side to the front

GYRO = 1.86


def gyro(k, y):
    R = 1.02
    with k.at(0, y, 0):
        # casing: a dark bowl behind the wheel, a bolted face in front
        k.lathe((0, 0, -.42), (0, 0, 1), [(0, 0), (.52, 0), (.60, .04), (1.08, .13), (1.17, .20), (1.17, .52), (1.29, .52), (1.29, .60), (1.275, .615), (1.13, .615), (1.13, .24), (0, .12)],
                'shell', PALE, n=48, cols=[PALE, PALE, PALE, PALE, PALE, PALE, PALE, ALLOY, STEEL, GRAPHITE, INK])
        for i in range(24):
            a = TAU * (i + .5) / 24
            p = (1.235 * math.cos(a), 1.235 * math.sin(a))
            k.sheet(circle(*p, .016, 8), .1965, 'void', INK)
        # wheel: heavy rim, thin web with openings, hub
        k.lathe((0, 0, -.13), (0, 0, 1), [(R - .19, .02), (R - .19, .0), (R, .0), (R, .29), (R - .012, .302), (R - .06, .302), (R - .066, .294), (R - .14, .294), (R - .146, .302), (R - .178, .302), (R - .19, .290), (R - .215, .20)],
                'steel', STEEL, n=48, cols=[DARK_ALLOY, DARK_ALLOY, DARK_ALLOY, STEEL, STEEL, DARK_ALLOY, DARK_ALLOY, DARK_ALLOY, STEEL, STEEL, ALLOY])
        holes = []
        for i in range(8):
            a = TAU * (i + .5) / 8
            holes.append([(math.cos(a + d) * r, math.sin(a + d) * r) for r, d in ((.43, .21), (.43, 0), (.43, -.21), (.72, -.27), (.72, -.135), (.72, 0), (.72, .135), (.72, .27))])
        ring = [_ccw(h) for h in holes]
        k.plate(circle(0, 0, R - .205, 48), .075, .05, 'steel', DARK_ALLOY, 0, ring, skip=True)
        for h in ring:
            k.band(offset(h, -.014), h, .075, .081, 'steel', ALLOY)
        k.lathe((0, 0, .07), (0, 0, 1), [(.34, 0), (.34, .030), (.325, .040), (.24, .045), (.215, .16), (.205, .17), (.13, .17), (.13, .155), (.085, .155), (.085, .30), (.075, .31), (0, .31)], 'steel', ALLOY, n=32,
                cols=[ALLOY, ALLOY, DARK_ALLOY, ALLOY, STEEL, ALLOY, INK, INK, STEEL, STEEL, STEEL])
        hexes(k, (0, 0, .112), (0, 0, 1), .285, 16, .015, col=STEEL)
        hexes(k, (0, 0, .24), (0, 0, 1), .168, 8, .012, col=DARK_ALLOY)
        # balance weights in the groove of the rim
        for a in (.5, .62, 2.9):
            with k.at(rz=a):
                k.box((R - .137, -.045, .150), (R - .069, .045, .176), 'alloy', BRONZE, skip=('-z',))
        # trunnions
        for s in (-1, 1):
            k.lathe((s * 1.15, 0, -.02), (s, 0, 0), [(.20, 0), (.20, .05), (.12, .06), (.12, .20), (.085, .20), (.085, .36)], 'steel', ALLOY, n=24)
            hexes(k, (s * 1.20, 0, -.02), (s, 0, 0), .165, 8, .014)


def _ccw(p):
    a = sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p)))
    return p if a > 0 else p[::-1]


def gyro_stand(k):
    """Turning stand: a box frame on castors, two uprights, gear on one side."""
    y = GYRO
    for s in (-1, 1):
        k.cbox((-1.72, .27, s * .60 - .08), (1.72, .45, s * .60 + .08), 'shell', PANEL, .010)
        for x in (-1.45, 1.45):
            castor(k, x, s * .60, .115, turn=x + s, top=.27)
        # upright: a tapered box
        lo = [(s * 1.43 - .09, .45, -.44), (s * 1.43 + .09, .45, -.44), (s * 1.43 + .09, .45, .44), (s * 1.43 - .09, .45, .44)]
        hi = [(s * 1.43 - .09, y - .10, -.17), (s * 1.43 + .09, y - .10, -.17), (s * 1.43 + .09, y - .10, .13), (s * 1.43 - .09, y - .10, .13)]
        k.mesh(lo + hi, [(3, 2, 6, 7), (1, 0, 4, 5), (2, 1, 5, 6), (0, 3, 7, 4)], 'shell', PANEL)
        k.cbox((s * 1.43 - .12, y - .20, -.22), (s * 1.43 + .12, y + .20, .18), 'graphite', IRON, .016)
        for q in (-.13, .09):
            k.cyl((s * 1.43, y + .20, q), (s * 1.43, y + .235, q), .028, 'steel', STEEL, n=6)
    for x in (-1.43, 1.43):
        k.box((x - .09, .29, -.52), (x + .09, .43, .52), 'graphite', IRON, skip=('+z', '-z'))
    # worm gear and handwheel on the right hand upright
    k.cbox((1.55, y - .17, -.17), (1.83, y + .17, .13), 'shell', SLATE, .014)
    k.cyl((1.69, y - .08, .13), (1.69, y - .08, .27), .018, 'steel', STEEL, n=10)
    k.tube([(1.69 + .17 * math.cos(a), y - .08 + .17 * math.sin(a), .25) for a in np.linspace(0, TAU, 21)], .012, 'steel', ALLOY, n=8, caps=(False, False))
    for i in range(3):
        a = TAU * i / 3 + .4
        k.cyl((1.69, y - .08, .25), (1.69 + .17 * math.cos(a), y - .08 + .17 * math.sin(a), .25), .009, 'steel', ALLOY, n=6, caps=(False, False))
    k.block('wheel', (-1.9, -.75), (1.9, .75), 3.1)


def gyro_cover(k):
    """The front of the casing, standing in a dolly, its ribbed inside to the
    room."""
    y = 1.60
    for s in (-1, 1):
        k.cbox((-.98, .20, s * .27 - .05), (.98, .32, s * .27 + .05), 'shell', SLATE, .008)
        for x in (-.80, .80):
            castor(k, x, s * .27, .080, turn=x * s, top=.20)
    for x in (-.55, .55):
        k.box((x - .05, .22, -.24), (x + .05, .30, .24), 'graphite', IRON, skip=('+z', '-z'))
        k.cbox((x - .10, .30, -.17), (x + .10, .30 + .19, .19), 'seal', RUBBER, .01)
    with k.at(0, y, 0, rx=-.05):
        k.lathe((0, 0, -.10), (0, 0, 1), [(1.29, 0), (1.29, .08), (1.275, .095), (1.14, .095), (1.10, .06), (.60, .02), (.34, .02), (.34, .11), (.26, .11), (.26, .05), (0, .05)], 'shell', PALE, n=48,
                cols=[ALLOY, ALLOY, STEEL, PALE, PALE, PALE, ALLOY, STEEL, INK, INK])
        for i in range(12):
            a = TAU * i / 12
            with k.at(rz=a):
                k.mesh([(.35, -.012, -.08), (1.11, -.012, -.05), (1.11, .012, -.05), (.35, .012, -.08), (.35, -.008, .0), (1.11, -.008, -.015), (1.11, .008, -.015), (.35, .008, .0)],
                       [(4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6)], 'shell', PALE)
        for i in range(24):
            a = TAU * (i + .5) / 24
            k.sheet(circle(1.235 * math.cos(a), 1.235 * math.sin(a), .016, 8), -.004, 'void', INK)
    k.block('wheel cover', (-1.3, -.4), (1.3, .4), 2.9)


def tracker(k, x, z):
    """Laser tracker on a tripod, aimed at the wheel."""
    with k.at(x, 0, z, ry=.7):
        for i in range(3):
            a = TAU * i / 3 + .5
            c, s = math.cos(a), math.sin(a)
            k.cyl((c * .07, 1.02, s * .07), (c * .42, .03, s * .42), .016, 'graphite', GRAPHITE, n=8)
            k.cyl((c * .06, 1.05, s * .06), (c * .26, .48, s * .26), .022, 'alloy', DARK_ALLOY, n=10)
            k.cyl((c * .42, 0, s * .42), (c * .42, .03, s * .42), .030, 'seal', RUBBER, n=10)
        k.cyl((0, .92, 0), (0, 1.18, 0), .032, 'alloy', ALLOY, n=12)
        k.lathe((0, 1.18, 0), (0, 1, 0), [(.085, 0), (.095, .01), (.095, .075), (.080, .085), (0, .085)], 'shell', PALE, n=20)
        for s in (-1, 1):
            k.cbox((s * .085 - .022, 1.262, -.055), (s * .085 + .022, 1.50, .055), 'shell', PALE, .008)
        k.lathe((0, 1.42, -.075), (0, 0, 1), [(0, 0), (.058, 0), (.062, .008), (.062, .125), (.050, .150), (.034, .150), (.034, .130), (0, .130)], 'graphite', GRAPHITE, n=18)
        with k.at(0, 1.42, .056):
            k.sheet(circle(0, 0, .012, 10), .002, 'signal', dim(ICE, .8))


# ---- beside the part

def rack(k, x, z, turn, seed):
    """Test rack on feet: two displays, plug-in units, a patch field, a shelf
    that folds out."""
    with k.at(x, 0, z, ry=turn):
        W, D, T = 1.24, .72, 2.06
        k.box((-W / 2 + .03, 0, -D / 2 + .03), (W / 2 - .03, .10, D / 2 - .06), 'graphite', INK, skip=('+y', '-y'))
        k.cbox((-W / 2, .10, -D / 2), (W / 2, T, D / 2 - .012), 'shell', SLATE, .008, skip=('-y',))
        k.plate(rect(-W / 2, .10, W / 2, T), D / 2, .012, 'graphite', GRAPHITE, .003)
        f = D / 2 + .012
        a, b = -W / 2 + .035, W / 2 - .035
        # displays side by side in one glass
        k.plate(cut(a, 1.36, b, T - .05, .012), f, .014, 'gloss', INK, .003)
        for i, page in enumerate(('RIG A', 'RIG B')):
            with k.at(a + (b - a) * (.25 + .5 * i), 1.68, f):
                ui(k, (b - a) * .48, .56, page, seed + i)
        # plug-in units
        y = 1.33
        for i, uh in enumerate((.133, .089, .089)):
            y -= uh + .006
            k.plate(rect(a, y, b, y + uh), f, .014, 'shell', (PANEL, SLATE, PANEL)[i], .002)
            for q in (a + .02, b - .02):
                screw(k, q, y + uh / 2, f, .006)
            if i == 0:
                for j in range(8):
                    q = a + .10 + j * .072
                    k.cyl((q, y + uh * .6, f), (q, y + uh * .6, f + .022), .015, 'graphite', GRAPHITE, n=6, caps=(False, True))
                    k.sheet(rect(q - .012, y + .022, q + .012, y + .028), f + .0014, 'signal', dim(GREEN if j % 3 else ICE, .7))
                k.sheet(rect(b - .42, y + .022, b - .06, y + uh - .022), f + .0014, 'gloss', INK)
            else:
                for j in range(12):
                    q = a + .08 + j * .078
                    k.sheet(circle(q, y + uh / 2, .016, 10), f + .0014, 'steel', ALLOY)
                    k.sheet(circle(q, y + uh / 2, .009, 8), f + .0028, 'void', INK)
        # shelf with a keyboard
        k.cbox((a, .985, f - .01), (b, 1.012, f + .30), 'graphite', IRON_PALE, .005)
        with k.lying(0, 1.012):
            k.sheet(rect(-.24, -f - .24, .20, -f - .06), .0015, 'soft', INK)
            for j in range(4):
                for i in range(12):
                    k.sheet(rect(-.232 + i * .036, -f - .232 + j * .042, -.202 + i * .036, -f - .196 + j * .042), .0030, 'soft', SLATE)
        # patch field with plugged leads, louvred power bay
        k.plate(rect(a, .62, b, .965), f, .014, 'shell', SLATE, .002)
        for j in range(2):
            for i in range(5):
                q, v = a + .16 + i * .22, .72 + j * .155
                k.lathe((q, v, f), (0, 0, 1), [(.044, 0), (.034, .042), (.020, .085)], 'steel', (ALLOY, BRONZE, DARK_ALLOY)[(i + j) % 3], n=10)
        k.plate(rect(a, .14, b, .605), f, .014, 'shell', PANEL, .002, [rect(a + .08, .20, b - .08, .54)])
        louvre(k, a + .08, .20, b - .08, .54, f - .004, pitch=.034, depth=.012, blade=.003)
        for i in range(5):
            # leads leave the field and gather on the floor
            q = a + .16 + i * .22
            e = np.array([-W / 2 - .10 - .05 * i, .030 + .004 * i, f + .16 + .07 * i])
            k.tube(spline([(q, .72, f + .08), (q - .02, .66, f + .16), (q - .10, .30, f + .22), (q * .5 - .30, .06, f + .24 + .03 * i), e], 2), .016, 'seal', (RUBBER, GRAPHITE, RUBBER, SLATE, RUBBER)[i], n=8)
        k.block('test rack', (-W / 2, -D / 2), (W / 2, D / 2 + .3), T)


def umbilicals(k):
    """Leads from the test rack over the floor and up to the coupling plate."""
    for i, (y, z, q) in enumerate(COUPLINGS):
        e, d = at_engine((3.30, y, z)), at_engine((3.62, y - .10 - .03 * i, z))
        s = np.array([2.72 - .03 * i, .034, -2.12 + .10 * i])
        mid = np.array([d[0] + .62 - .05 * i, .034 + .02 * i, d[2] + .30 + .07 * i])
        k.tube(spline([s, (s[0] - .30, .034, s[2] + .30), mid, (d[0] + .30, .62 + .05 * i, d[2] + .16), d, e], 3), q * 1.3, 'seal', (RUBBER, GRAPHITE, SLATE, RUBBER, GRAPHITE)[i], n=8, caps=(False, False))


def shelf(k, x0, x1, kind):
    """Rack on the rear wall, two rows upright in cradles: turbine wheels for
    the engine, rotor rings and bearings for the reaction wheel."""
    z0, z1 = REAR, REAR + .70
    n = 4
    k.sheet(rect(x0, .12, x1, 2.95), z0 + .012, 'shell', SLATE)
    for i in range(3):
        x = x0 + (x1 - x0) * i / 2 + (.04 if i == 0 else -.04 if i == 2 else 0)
        for z in (z0 + .06, z1 - .04):
            k.rhs((x, 0, z), (x, 2.95, z), .07, .07, 'graphite', GRAPHITE, up=(1, 0, 0), caps=(False, True))
    for j, y in enumerate((.32, 1.62, 2.90)):
        for z in (z0 + .16, z1 - .16):
            k.box((x0, y - .10, z - .03), (x1, y, z + .03), 'shell' if j == 2 else 'graphite', IRON_PALE)
    for j, y in enumerate((.32, 1.62)):
        for i in range(n):
            if (i, j) == (2 + kind, 1):
                continue
            x = x0 + (x1 - x0) * (i + .5) / n
            R = min(.50 if j == 0 else .44, (x1 - x0) / n * .47) - .03 * ((i + kind) % 2)
            for z in (z0 + .16, z1 - .16):
                k.prism([(x - .13, y), (x + .13, y), (x + .13, y + .10), (x, y + .035), (x - .13, y + .10)], z - .032, z + .032, 'seal', RUBBER)
            if kind == 0:
                blisk(k, x, y + .03 + R, (z0 + z1) / 2 + .02, R, turn=.20)
            else:
                bearing(k, x, y + .03 + R, (z0 + z1) / 2 + .02, R, (i + j) % 2, turn=.20)
    k.box((x0, 2.95, z0), (x1, 2.97, z1), 'graphite', GRAPHITE, only=['+y', '+z', '-y'])
    for i in range(2):
        a, b = split(x0 + .1, x1 - .1, (1, 1))[i]
        crate(k, (a + b) / 2, 2.97, z0 + .36, (b - a) * .86, .42, .60, SLATE if i else GRAPHITE)
    with below(k, 2.80, z1 - .06):
        k.sheet(rect(x0 + .12, -.016, x1 - .12, .016), -.001, 'lamp', dim(DAY, .5))
        k.light('area', ((x0 + x1) / 2, 0, .02), (0, -.5, 1), DAY, 60, size=x1 - x0 - .3, size_y=.03, spread=math.radians(170))
    k.block('wheel rack', (x0, z0), (x1, z1), 3.4)


def blisk(k, x, y, z, R, turn=0.0, blades=18):
    """Bladed disc, facing the front."""
    with k.at(x, y, z, ry=turn):
        k.lathe((0, 0, -.05), (0, 0, 1), [(R * .76, 0), (R * .76, .10), (R * .62, .10), (R * .56, .072), (R * .34, .066), (R * .28, .118), (R * .17, .122), (R * .17, .06)],
                'steel', ALLOY, n=20, cols=[ALLOY, STEEL, ALLOY, DARK_ALLOY, ALLOY, STEEL, INK])
        for i in range(blades):
            a = TAU * i / blades
            c, s = math.cos(a), math.sin(a)
            u, v = np.array([c, s, 0]), np.array([-s, c, 0])
            w = .034 * R / .45
            p = [u * R * .755 - v * w + np.array([0, 0, -.040]), u * R * .755 + v * w + np.array([0, 0, .042]),
                 u * R + v * w * 1.5 + np.array([0, 0, .020]), u * R - v * w * 1.5 + np.array([0, 0, -.034])]
            k.mesh(p, [(0, 1, 2, 3), (3, 2, 1, 0)], 'steel', DARK_ALLOY if i % 2 else ALLOY)


def bearing(k, x, y, z, R, wound, turn=0.0):
    """A wound stator ring, or a ball race in its cage."""
    with k.at(x, y, z, ry=turn):
        k.lathe((0, 0, -.07), (0, 0, 1), [(R, 0), (R, .13), (R * .97, .14), (R * .84, .14), (R * .82, .10)], 'steel', ALLOY, n=26, cols=[ALLOY, STEEL, STEEL, DARK_ALLOY])
        if wound:
            k.lathe((0, 0, -.07), (0, 0, 1), [(R * .82, .10), (R * .60, .10), (R * .60, .0)], 'graphite', GRAPHITE, n=26)
            for i in range(18):
                with k.at(rz=TAU * i / 18):
                    k.box((R * .63, -R * .070, .03), (R * .80, R * .070, .062), 'alloy', BRONZE, skip=('-z',))
        else:
            k.lathe((0, 0, -.07), (0, 0, 1), [(R * .82, .10), (R * .72, .09), (R * .70, .10), (R * .70, .14), (R * .56, .14), (R * .56, 0)], 'steel', DARK_ALLOY, n=26, cols=[INK, INK, DARK_ALLOY, STEEL, ALLOY])
            for i in range(14):
                a = TAU * i / 14
                k.sphere((R * .76 * math.cos(a), R * .76 * math.sin(a), .035), R * .055, 'steel', STEEL, n=8, m=4)


def wall_display(k, x, y, W, H, page, seed):
    """Large display on two brackets, a lamp line under it."""
    z = REAR
    for s in (-1, 1):
        k.box((x + s * W * .28 - .06, y - H * .36, z), (x + s * W * .28 + .06, y + H * .36, z + .10), 'graphite', GRAPHITE, skip=('-z', '+z'))
    k.cbox((x - W / 2 - .03, y - H / 2 - .06, z + .10), (x + W / 2 + .03, y + H / 2 + .03, z + .155), 'graphite', GRAPHITE, .010, skip=('-z',))
    k.plate(rect(x - W / 2, y - H / 2, x + W / 2, y + H / 2), z + .158, .004, 'gloss', INK, .002)
    with k.at(x, y, z + .158):
        ui(k, W, H, page, seed + 7)


def gas_panel(k, x, seed):
    """Supply panel under the mains: a bottle row behind bars, regulators."""
    z = REAR
    k.plate(rect(x - .72, 1.10, x + .72, 2.30), z + .030, .030, 'shell', PALE, .006)
    screws(k, corners(x - .72, 1.10, x + .72, 2.30, .05), z + .030, .010)
    for i in range(3):
        q = x - .44 + i * .44
        r = (.030, .024, .030)[i]
        col = (ALLOY, BRONZE, ALLOY)[i]
        zc = z + .10
        yt = (4.42, 4.74, 4.42)[i]
        k.tube([(q, 1.02, zc), (q, 3.95, zc), (q, 3.95, z + .18), (q, yt, z + .18)] if i != 1 else [(q, 1.02, zc), (q, 4.02, zc), (q, 4.02, z + .18), (q, yt, z + .18)], r, 'steel', col, n=10, bend=.06, steps=2, caps=(True, False))
        # regulator: body, spring housing, two dials
        k.cbox((q - .055, 1.56, zc - .045), (q + .055, 1.72, zc + .055), 'steel', col, .008)
        k.lathe((q, 1.64, zc + .055), (0, 0, 1), [(.040, 0), (.040, .05), (.028, .06), (.050, .085), (.050, .115), (0, .118)], 'graphite', GRAPHITE, n=12)
        for s in (-1, 1):
            gauge(k, q + s * .085, 1.80, zc + .02, .052, .3 + .2 * s + .1 * i)
            k.cyl((q + s * .045, 1.70, zc), (q + s * .085, 1.80, zc), .008, 'steel', ALLOY, n=6, caps=(False, False))
        # ball valve with a lever, outlet coupling
        k.cbox((q - .038, 1.32, zc - .038), (q + .038, 1.42, zc + .038), 'steel', ALLOY, .008)
        k.box((q - .010, 1.36, zc + .038), (q + .010, 1.38, zc + .056), 'steel', DARK_ALLOY)
        k.box((q - .012, 1.36, zc + .056), (q + .13, 1.38, zc + .064), 'soft', SLATE if i != 1 else OCHRE)
        k.lathe((q, 1.10, zc), (0, -1, 0), [(r, 0), (r + .016, .006), (r + .016, .07), (r + .006, .078), (0, .08)], 'steel', DARK_ALLOY, n=12)


def gauge(k, x, y, z, r, v=.4):
    """Dial with a needle."""
    k.lathe((x, y, z - .02), (0, 0, 1), [(r, 0), (r, .030), (r * .90, .034), (r * .88, .026)], 'alloy', ALLOY, n=14)
    k.sheet(circle(x, y, r * .90, 14), z + .008, 'print', PALE)
    a = math.radians(225 - 270 * v)
    c, s = math.cos(a), math.sin(a)
    t = r * .035
    k.sheet([(x - c * r * .2 + s * t, y - s * r * .2 - c * t), (x + c * r * .74 + s * t * .3, y + s * r * .74 - c * t * .3), (x + c * r * .74 - s * t * .3, y + s * r * .74 + c * t * .3), (x - c * r * .2 - s * t, y - s * r * .2 + c * t)], z + .0095, 'print', INK)
    for i in range(5):
        b = math.radians(225 - 67.5 * i)
        c, s = math.cos(b), math.sin(b)
        k.sheet([(x + c * r * .72 + s * t * .6, y + s * r * .72 - c * t * .6), (x + c * r * .84 + s * t * .6, y + s * r * .84 - c * t * .6), (x + c * r * .84 - s * t * .6, y + s * r * .84 + c * t * .6), (x + c * r * .72 - s * t * .6, y + s * r * .72 + c * t * .6)], z + .0095, 'print', INK)
