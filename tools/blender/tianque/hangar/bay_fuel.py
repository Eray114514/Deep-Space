"""Supply bays: a propellant vessel on a steel frame, hose stations under it,
the switchgear and the shore power reel beside them."""
from bay_engine import gauge
from bay_parts import *

REAR = BACK + .05
DECKY = 3.62                     # top of the frame that carries the vessel
FACE = -3.28                     # front of the hose stations
PITCH = 2.72                     # breadth of a station


def build(k, w, h, seed=0, mirror=False):
    H = h - SILL
    with k.at(mirror='x' if mirror else None):
        shell(k, w, H, seed)
        x0 = -w + .42
        if seed == 0:
            x1 = x0 + 3 * PITCH
            frame(k, x0, 3)
            vessel(k, (x0 + x1) / 2, DECKY + .16 + 1.02, -3.62, 1.02, 7.5, 'FUEL 4', (-2.35, 2.35))
            manifold(k, x0, 3)
            station(k, x0, 'COOLANT', 0, seed)
            station(k, x0 + PITCH, 'FUEL', 1, seed, out=True)
            station(k, x0 + 2 * PITCH, 'OXYGEN', 2, seed)
            bottles(k, x1 + .42, 3)
            switchgear(k, x1 + 2.75, 4, H, seed)
            shore(k, w - 1.22, seed)
            pulpit(k, x1 + 1.30, -2.35, seed)
            cart(k, -1.55, -.62, .35)
            pulled_hose(k, x0 + 1.5 * PITCH, (-1.55, -.62, .35))
        else:
            x1 = x0 + 2 * PITCH
            frame(k, x0, 2)
            for y in (DECKY + .14 + .64, DECKY + .14 + 1.98):
                vessel(k, (x0 + x1) / 2, y, -3.95, .64, 5.1, 'COOLANT', (-1.5, 1.5), small=True)
            manifold(k, x0, 2)
            station(k, x0, 'COOLANT', 2, seed)
            station(k, x0 + PITCH, 'OXYGEN', 0, seed)
            shore(k, x1 + 1.45, seed)
            switchgear(k, x1 + 2.85, 4, H, seed)
            bottles(k, w - 2.35, 3)
            pulpit(k, w - 3.35, -2.15, seed)


def shell(k, w, H, seed):
    floor(k, w, 6, DECK, rows=(1.95, 2.35), ramps=[(-3.1, -.1)] if seed == 0 else [(.6, 3.6)])
    # slot drain along the front of the stations
    with k.lying():
        k.sheet(rect(-w + .3, 1.985, w - .3, 2.315), .0165, 'steel', DARK_ALLOY)
        for y in (2.06, 2.12, 2.18, 2.24):
            k.sheet(rect(-w + .36, y - .011, w - .36, y + .011), .0185, 'void', INK)
        for x in np.linspace(-w + .3, w - .3, 8)[1:-1]:
            k.sheet(rect(x - .035, 1.985, x + .035, 2.315), .0200, 'steel', DARK_ALLOY)
    skirting(k, -w, w)
    wall(k, -w, w, [.12, 2.72, 3.62, H], [(3, 3, 3), (1,), (4, 5, 4)], [[SLATE], [SLATE], [SLATE]])
    lining(k, w)
    light_bar(k, -w + 1.4, -.5, 6.30, -1.05, 560, H, up=.35)
    light_bar(k, .5, w - 1.4, 6.30, -1.05, 560, H, up=.35)


# ---- the vessel and what carries it

def frame(k, x0, n):
    """Portal frame over the stations."""
    x1 = x0 + n * PITCH
    zb = REAR + .16
    for i in range(n + 1):
        x = x0 + i * PITCH
        k.cbox((x - .10, 0, FACE - .22), (x + .10, DECKY - .30, FACE + .02), 'shell', PANEL, .012, skip=('+y', '-y'))
        k.box((x - .16, 0, FACE - .28), (x + .16, .022, FACE + .08), 'graphite', GRAPHITE, skip=('-y',))
        # rib between front and rear beam
        k.box((x - .06, DECKY - .28, zb), (x + .06, DECKY - .04, FACE - .16), 'graphite', IRON, skip=('+z', '-z'))
        # gusset plates
        for s in ((1,) if i == 0 else (-1,) if i == n else (-1, 1)):
            t = [(s * .098, DECKY - .302), (s * .42, DECKY - .302), (s * .098, DECKY - .62)]
            with k.at(x=x):
                k.plate(_ccw(t), FACE - .08, .02, 'shell', PANEL, 0)
    for z, d in ((FACE - .10, .12), (zb, .10)):
        s = [(DECKY - .30, z - d), (DECKY - .30, z + d), (DECKY - .265, z + d), (DECKY - .265, z + .018), (DECKY - .035, z + .018), (DECKY - .035, z + d), (DECKY, z + d), (DECKY, z - d)]
        k.prism_x(s, x0 - .18, x1 + .18, 'shell', PANEL, caps=True)
        for i in range(n * 3 + 1):
            x = x0 + (x1 - x0) * i / (n * 3)
            if i % 3:
                k.box((x - .010, DECKY - .265, z + .018), (x + .010, DECKY - .035, z + d - .008), 'shell', PANEL, only=['+x', '-x', '+z'])
    k.block('stations', (x0 - .1, REAR), (x1 + .1, FACE + .05), 6.0)


def vessel(k, x, y, z, R, L, name, saddles, small=False):
    """Horizontal pressure vessel with 2:1 elliptical ends, insulated; bands
    over the joints of the jacket, saddles, a manhole in the end."""
    n = 32 if small else 40
    head = [(R * math.sin(t), -R * .5 * math.cos(t)) for t in np.linspace(0, math.pi / 2, 6)]
    c = L / 2 - R * .5
    prof = [(0, -c - R * .5)] + [(r, -c + q) for r, q in head[1:]] + [(r, c - q) for r, q in head[1:-1][::-1]] + [(0, c + R * .5)]
    prof.insert(6, (R, c))
    k.lathe((x, y, z), (1, 0, 0), prof, 'shell', PALE, n=n)
    for q in [-c, c] + list(np.linspace(-c, c, 4)[1:-1]):
        k.lathe((x + q - .028, y, z), (1, 0, 0), [(R - .002, 0), (R + .010, .002), (R + .010, .054), (R - .002, .056)], 'alloy', DARK_ALLOY if abs(q) == c else ALLOY, n=n)
    for q in saddles:
        # saddle: web with a curved top, base plate, holding strap
        a0, a1 = math.radians(218), math.radians(322)
        top = [(R + .014) * np.array([math.cos(a), math.sin(a)]) for a in np.linspace(a0, a1, 13)]
        foot_y = -R - .14
        o = [(-.60 * R, foot_y), (.60 * R, foot_y)] + [tuple(p) for p in top[::-1]]
        with k.frame((x + q, y, z), (0, 0, -1), (0, 1, 0)):
            k.plate(o, .11, .22, 'graphite', IRON, 0)
        with k.frame((x + q, y, z), (0, 0, 1), (0, 1, 0)):
            k.sheet(_ccw(flipped(o)), .11, 'graphite', IRON)
        k.lathe((x + q - .05, y, z), (1, 0, 0), [(R + .008, 0), (R + .020, .001), (R + .020, .099), (R + .008, .100)], 'graphite', IRON_PALE, n=n)
    # manhole in the end towards the middle of the bay
    e = x + c + R * .5
    k.lathe((e - .06, y, z), (1, 0, 0), [(.30 * R, 0), (.30 * R, .10), (.38 * R, .10), (.38 * R, .176), (0, .176)], 'steel', ALLOY, n=20, cols=[PALE, ALLOY, ALLOY, ALLOY])
    hexes(k, (e + .116, y, z), (1, 0, 0), .335 * R, 12, .017)
    # name plate on two stand-offs
    s = .20 if small else .30
    wide = 1.5 if small else 2.5
    k.cbox((x - wide / 2, y - s * .85, z + R + .035), (x + wide / 2, y + s * .85, z + R + .050), 'shell', SLATE, .004)
    for q in (-wide * .35, wide * .35):
        k.box((x + q - .03, y - .03, z + R - .01), (x + q + .03, y + .03, z + R + .035), 'graphite', GRAPHITE, only=['+x', '-x', '+y', '-y'])
    text(k, name, s, PALE, x, y - s * .35, z + R + .050, 'c')


def _ccw(p):
    a = sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p)))
    return p if a > 0 else p[::-1]


def manifold(k, x0, n):
    """Header under the vessel, an actuated valve and a drop per station."""
    y, z = DECKY + .10, FACE + .16
    x1 = x0 + n * PITCH
    k.cyl((x0 + .30, y, z), (x1 + .30, y, z), .075, 'steel', ALLOY, n=14, caps=(True, True))
    for i in range(n):
        x = x0 + (i + .5) * PITCH + .62
        flange(k, (x - .42, y, z), (1, 0, 0), .075, 6, n=14)
        # tee, valve body with yoke, square actuator, drop into the station
        k.lathe((x, y, z), (0, -1, 0), [(.092, -.09), (.092, .10), (.120, .10), (.120, .15)], 'steel', ALLOY, n=14)
        k.lathe((x, y - .15, z), (0, -1, 0), [(.075, 0), (.118, .045), (.118, .135), (.075, .18)], 'steel', DARK_ALLOY, n=12)
        k.lathe((x, y - .33, z), (0, -1, 0), [(.12, 0), (.12, .045), (.060, .046), (.060, .24)], 'steel', ALLOY, n=14)
        k.cyl((x, y - .24, z + .09), (x, y - .24, z + .17), .035, 'steel', ALLOY, n=10, caps=(False, False))
        k.cbox((x - .085, y - .335, z + .17), (x + .085, y - .145, z + .36), 'shell', SLATE, .010)
        k.cyl((x, y - .145, z + .265), (x, y - .125, z + .265), .055, 'gloss', INK, n=12)
        k.sheet(rect(x - .05, y - .30, x + .05, y - .285), z + .3612, 'signal', dim(GREEN if i else ICE, .8))


# ---- hose stations

def station(k, x0, name, kind, seed, out=False):
    """Between two posts: a drum with its hose behind the upper opening, the
    coupling panel below. `out`: the hose is in use."""
    a, b = x0 + .13, x0 + PITCH - .13
    xm = (a + b) / 2
    z = FACE - .06
    top = DECKY - .34
    # lining of the opening
    k.sheet(rect(a, 1.34, b, top), z - 1.25, 'shell', SLATE)
    k.quad((a, 1.36, z), (b, 1.36, z), (b, 1.36, z - 1.25), (a, 1.36, z - 1.25), 'graphite', GRAPHITE)
    for x, d in ((a, 1), (b, -1)):
        k.face([(x, 0, z), (x, 0, z - 1.25), (x, top, z - 1.25), (x, top, z)], (d, 0, 0), 'shell', SLATE)
    with below(k, top + .02, z - .10):
        k.sheet(rect(a + .10, -.035, b - .10, .035), .001, 'lamp', dim(DAY, .7))
        k.light('area', (xm, 0, .012), (0, -.25, 1), DAY, 60, size=b - a - .2, size_y=.07, spread=math.radians(170))
    # head plate with the name
    k.plate(rect(a, top - .30, b, top), z + .02, .03, 'shell', PALE, .006)
    text(k, name, .150, SLATE, a + .12, top - .215, z + .02)
    lamp_dot(k, b - .14, top - .15, z + .02, GREEN if not out else AMBER, .018)
    drum(k, xm, 2.18, z - .62, .56, 1.62, (.042, .036, .030)[kind], (RUBBER, GRAPHITE, SLATE)[kind])
    panel(k, a, b, z, kind, seed, out)


def drum(k, x, y, z, R, W, r, col):
    """Hose drum on two bearings. Only the side towards the bay is wound."""
    core = R - .13
    r = max(r, .046)
    turns = int((W - .10) / (2 * r))
    p = (W - .10) / turns
    prof = []
    for i in range(turns):
        q = -(W - .10) / 2 + i * p
        prof += [(core + .055, q), (core + .055 + r * .85, q + p * .25), (core + .055 + r * .85, q + p * .75)]
    prof.append((core + .055, (W - .10) / 2))
    a = np.radians(np.linspace(-60, 150, 11))
    m = len(a)
    pts = [(x + h, y + q * math.sin(t), z + q * math.cos(t)) for q, h in prof for t in a]
    k.mesh(pts, [(i * m + j, (i + 1) * m + j, (i + 1) * m + j + 1, i * m + j + 1) for i in range(len(prof) - 1) for j in range(m - 1)], 'seal', col)
    for s in (-1, 1):
        q = x + s * W / 2
        k.lathe((q - .016, y, z), (1, 0, 0), [(R - .075, 0), (R, 0), (R + .008, .016), (R, .032), (R - .075, .032), (R - .075, 0)], 'shell', PANEL, n=20)
        for i in range(6):
            t = TAU * i / 6
            c, n = math.cos(t), math.sin(t)
            k.rhs((q, y + .06 * c, z + .06 * n), (q, y + (R - .06) * c, z + (R - .06) * n), .02, .09, 'shell', PANEL, up=(0, -n, c), caps=(False, False))
        k.lathe((q - s * .02, y, z), (s, 0, 0), [(.10, 0), (.10, .05), (.05, .055), (.05, .16)], 'steel', ALLOY, n=12)
        k.box((q + s * .055 - .035, 1.36, z - .16), (q + s * .055 + .035, y + .09, z + .10), 'graphite', IRON, skip=('-y', '-z'))


def panel(k, a, b, z, kind, seed, out):
    """Coupling panel: holster with the hose head, display, two valves."""
    xm = (a + b) / 2
    y0, y1 = .10, 1.34
    k.box((a, 0, z - .2), (b, y0, z - .05), 'graphite', INK, only=['+z'])
    recess = cut(xm - .30, .62, xm + .30, 1.22, .06)
    k.plate(rect(a, y0 + .33, b, y1), z + .02, .04, 'shell', PALE, .006, [recess])
    k.plate(rect(a, y0, b, y0 + .32), z + .02, .04, 'shell', PANEL, .006, [rect(a + .30, y0 + .08, b - .30, y0 + .24)])
    louvre(k, a + .30, y0 + .08, b - .30, y0 + .24, z + .012, pitch=.032, depth=.02, blade=.003)
    screws(k, corners(a, y0 + .33, b, y1, .045), z + .02, .010)
    k.prism_x([(y1, z - .30), (y1, z + .035), (y1 + .012, z + .045), (y1 + .030, z + .045), (y1 + .030, z - .30)], a, b, 'alloy', DARK_ALLOY)
    sunk(k, recess, z + .014, .26, 'graphite', GRAPHITE, ('graphite', SLATE))
    # holster cup, head and hose
    zc = z - .06
    k.lathe((xm, .74, zc), (0, 1, 0), [(.10, 0), (.10, .10), (.085, .10), (.080, .03)], 'alloy', DARK_ALLOY, n=16)
    k.box((xm - .06, .76, z - .24), (xm + .06, .82, zc - .06), 'graphite', IRON, skip=('+z', '-z'))
    # fairlead over the panel
    for s in (-1, 1):
        k.cyl((xm + s * .075, y1 + .03, z - .035), (xm + s * .075, y1 + .17, z - .035), .024, 'steel', ALLOY, n=12)
    k.cyl((xm - .13, y1 + .075, z + .022), (xm + .13, y1 + .075, z + .022), .022, 'steel', ALLOY, n=12)
    k.box((xm - .15, y1 + .03, z - .08), (xm + .15, y1 + .042, z + .045), 'graphite', IRON, skip=('-y',))
    r = (.042, .036, .030)[kind]
    col = (RUBBER, GRAPHITE, SLATE)[kind]
    zd = z - .62 + .56 - .13 + .055 + r * .9
    start = [(xm + .25, 2.18, zd), (xm + .16, 1.86, zd + .02), (xm + .02, 1.60, z - .03), (xm, y1 + .12, z - .01)]
    if not out:
        k.tube(spline(start + [(xm, 1.36, z + .055), (xm, 1.26, z + .05), (xm, 1.20, z - .03), (xm, 1.10, zc)], 2), r, 'seal', col, n=12, caps=(False, False))
        head(k, xm, .80, zc, r)
    # display and touch keys at the left, valves at the right
    x = a + .42
    k.plate(cut(x - .24, .72, x + .24, 1.18, .010), z + .028, .010, 'gloss', INK, .003)
    with k.at(x, .985, z + .028):
        ui(k, .44, .34, 'FLOW', seed * 3 + kind)
    for i in range(3):
        k.box((x - .20 + i * .105, .745, z + .028), (x - .12 + i * .105, .795, z + .034), 'soft', SLATE, skip=('-z',))
    for i in range(2):
        q = b - .56 + i * .28
        k.lathe((q, .84, z + .02), (0, 0, 1), [(.075, 0), (.075, .012), (.050, .016), (.050, .050), (0, .055)], 'steel', ALLOY, n=14)
        with k.at(q, .84, z + .072, rz=(-.5 if i else .0) + (.0 if not out else 1.57 * (1 - i))):
            k.cbox((-.016, -.03, 0), (.016, .155, .018), 'soft', SLATE if (i, kind) != (1, 1) else OCHRE, .004)
        gauge(k, q, 1.09, z + .040, .062, .35 + .22 * i + .1 * kind)


def head(k, x, y, z, r, axis=(0, 1, 0)):
    """Dry-break hose head: probe, locking sleeve, two handles."""
    k.lathe((x, y, z), axis, [(0, -.03), (.052, -.03), (.055, .05), (.072, .055), (.072, .13), (.060, .14), (.060, .17), (.072, .175), (.072, .20), (r + .012, .23), (r + .006, .34)], 'steel', ALLOY, n=12,
            cols=[INK, STEEL, ALLOY, SLATE, ALLOY, INK, ALLOY, ALLOY, DARK_ALLOY, RUBBER])
    u, v, w = k._basis(axis)
    o = np.array([x, y, z], float)
    for s in (-1, 1):
        p = [o + w * .10 + u * s * .06, o + w * .10 + u * s * .145, o + w * .24 + u * s * .145, o + w * .19 + u * s * .06]
        k.tube(p, .011, 'seal', RUBBER, n=6, bend=.03, steps=1, caps=(False, False))


# ---- the hose in use

def cart(k, x, z, turn):
    """Low cart that takes a hose head to the ship: mast with a swivel arm."""
    with k.at(x, 0, z, ry=turn):
        k.cbox((-.42, .16, -.30), (.42, .25, .30), 'shell', PANEL, .012)
        for a in (-1, 1):
            for b in (-1, 1):
                castor(k, a * .33, b * .25, .070, turn=a + b * .6, top=.16)
        k.cbox((-.34, .25, -.20), (-.02, .62, .20), 'shell', PALE, .010)
        k.plate(rect(-.31, .29, -.05, .58), .204, .004, 'shell', SLATE, .002)
        grip(k, -.24, -.12, .53, .204, .030, .007)
        k.cbox((.12, .25, -.07), (.26, 1.02, .07), 'graphite', GRAPHITE, .010)
        k.cyl((.19, 1.00, 0), (.19, 1.09, 0), .048, 'steel', ALLOY, n=14)
        k.tube([(.19, 1.07, -.02), (.19, 1.07, -.32), (.02, 1.07, -.32), (-.02, 1.07, -.32)], .017, 'alloy', DARK_ALLOY, n=8, bend=.05, steps=3)
        k.lathe((.19, .96, .07), (0, 0, 1), [(.085, 0), (.085, .05), (.070, .05), (.065, .02)], 'alloy', DARK_ALLOY, n=16)
        head(k, .19, .96, .16, .036, axis=(0, -.10, 1))
        k.block('hose cart', (-.45, -.35), (.45, .6), 1.1)


def pulled_hose(k, x, to):
    """From the fairlead over the floor to the cart, slack lying in a bend."""
    cx, cz, t = to
    c, s = math.cos(t), math.sin(t)

    def on_cart(a, y, b):
        return (cx + a * c + b * s, y, cz - a * s + b * c)
    r, z = .036, FACE - .06
    zd = z - .62 + .56 - .13 + .055 + r * .9
    pts = [(x + .25, 2.18, zd), (x + .16, 1.86, zd + .02), (x + .02, 1.60, z - .03), (x, 1.46, z - .01), (x, 1.39, z + .10), (x + .02, .95, z + .30), (x + .06, .32, z + .42), (x + .22, .052, z + .72),
           (x + .75, .052, z + 1.05), (x + 1.15, .052, z + .85), (x + 1.55, .052, z + .80), (x + 1.85, .052, z + 1.30), (x + 1.70, .052, z + 1.95), (x + 1.35, .052, z + 2.45), (x + 1.45, .052, z + 3.05),
           on_cart(-.35, .054, 1.05), on_cart(.05, .10, 1.10), on_cart(.18, .50, .92), on_cart(.19, .82, .66), on_cart(.19, .93, .48)]
    k.tube(spline(pts, 3), r, 'seal', GRAPHITE, n=12, caps=(False, False))


# ---- the other half

def bottles(k, x0, n):
    """Upright accumulators on a skid, strapped, with a common header."""
    r, z = .255, REAR + .42
    W = n * .60 + .10
    k.box((x0, 0, z - .34), (x0 + W, .13, z + .34), 'graphite', IRON, skip=('-y', '-z'))
    k.box((x0, .13, REAR), (x0 + W, 2.95, REAR + .06), 'shell', SLATE, skip=('-z', '-y'))
    for i in range(n):
        x = x0 + .35 + i * .60
        prof = [(r * .9, 0), (r, .03), (r, 2.05)] + [(r * math.cos(t), 2.05 + r * .55 * math.sin(t)) for t in np.linspace(.35, 1.3, 3)] + [(.055, 2.05 + r * .56), (.055, 2.26), (0, 2.27)]
        k.lathe((x, .15, z), (0, 1, 0), prof, 'shell', PALE if i != 1 else PANEL, n=16, cols=[GRAPHITE] + [PALE if i != 1 else PANEL] * 5 + [ALLOY, ALLOY])
        for y in (.72, 1.72):
            k.lathe((x, y, z), (0, 1, 0), [(r, 0), (r + .012, .001), (r + .012, .070), (r, .071)], 'graphite', GRAPHITE, n=16)
            k.box((x - .05, y + .008, z + r + .006), (x + .05, y + .062, z + r + .040), 'steel', ALLOY, skip=('-z',))
        k.cbox((x - .05, 2.42, z - .05), (x + .05, 2.52, z + .05), 'steel', DARK_ALLOY, .008)
        k.cyl((x, 2.52, z), (x, 2.80, z), .020, 'steel', ALLOY, n=10, caps=(False, False))
        k.cyl((x + .05, 2.47, z), (x + .13, 2.47, z), .010, 'steel', ALLOY, n=8)
        k.lathe((x + .13, 2.47, z), (1, 0, 0), [(.012, 0), (.050, .006), (.050, .022), (0, .024)], 'soft', SLATE, n=12)
        gauge(k, x, 2.62, z + .055, .055, .55 + .08 * i)
        k.sheet(rect(x - .07, 1.20, x + .07, 1.42), z + r + .003, 'print', SLATE)
    k.cyl((x0 + .15, 2.80, z), (x0 + W, 2.80, z), .038, 'steel', ALLOY, n=12)
    k.tube([(x0 + .15, 2.80, z), (x0 + .02, 2.80, z), (x0 + .02, DECKY + .10, z), (x0 + .02, DECKY + .10, z + .4)], .038, 'steel', ALLOY, n=12, bend=.10, steps=3)
    k.block('accumulators', (x0, z - .34), (x0 + W, z + .34), 2.9)


def switchgear(k, x0, n, H, seed):
    """Row of cabinets with a bus duct over them."""
    W, top, z0, z1 = .86, 2.36, REAR, REAR + .86
    x1 = x0 + n * W
    k.cbox((x0, .10, z0), (x1, top, z1 - .021), 'graphite', SLATE, .006, skip=('-z', '-y', '+z'))
    k.box((x0 + .02, 0, z0), (x1 - .02, .10, z1 - .08), 'graphite', INK, only=['+z', '+x', '-x'])
    for i in range(n):
        a, b = x0 + i * W, x0 + (i + 1) * W
        xm = (a + b) / 2
        if i == 1 + seed % 2:
            # breakers behind glass
            hole = rect(a + .10, .95, b - .10, 2.10)
            k.plate(rect(a + .003, .103, b - .003, top - .003), z1, .020, 'shell', PANEL, .003, [hole], edge=('graphite', INK))
            sunk(k, hole, z1 - .012, .20, 'graphite', GRAPHITE, ('graphite', INK))
            for j in range(4):
                y = 1.02 + j * .27
                k.box((a + .11, y + .185, z1 - .20), (b - .11, y + .200, z1 - .15), 'steel', BRONZE, only=['+z', '+y', '-y'])
                for m in range(4):
                    q = a + .135 + m * .150
                    k.box((q, y, z1 - .20), (q + .125, y + .165, z1 - .10), 'shell', SLATE, only=['+z', '+y', '+x', '-x'])
                    on = (m * 3 + j) % 5
                    k.box((q + .045, y + (.085 if on else .040), z1 - .10), (q + .080, y + (.125 if on else .080), z1 - .070), 'soft', PALE, skip=('-z',))
                    k.sheet(rect(q + .02, y + .020, q + .045, y + .028), z1 - .0988, 'signal', dim(GREEN if on else AMBER, .8))
            k.sheet(hole, z1 - .008, 'glass', (.02, .03, .035))
        else:
            door(k, a, b, .10, top, z1, PANEL if i % 2 else PALE, left=i % 2 == 0, vent=True)
            k.plate(rect(xm - .16, 1.52, xm + .16, 1.74), z1 + .004, .004, 'gloss', INK, .001)
            with k.at(xm, 1.63, z1 + .004):
                ui(k, .30, .20, 'BUS', seed + i)
            for j in range(3):
                lamp_dot(k, xm - .10 + j * .10, 1.45, z1, (GREEN, ICE, AMBER)[j] if j != 2 or i == 3 else GREEN, .008)
    # bus duct
    c = x0 + n * W * .62
    k.cbox((c - .30, top - .01, z0 + .10), (c + .30, top + .16, z0 + .62), 'graphite', IRON, .010)
    k.box((c - .22, top + .16, z0 + .16), (c + .22, H, z0 + .56), 'shell', PANEL, skip=('-y', '+y', '-z'))
    for y in np.arange(top + .85, H - .2, 1.15):
        k.box((c - .245, y - .03, z0 + .16), (c + .245, y + .03, z0 + .585), 'graphite', GRAPHITE, skip=('-z',))
    k.block('switchgear', (x0, z0), (x1, z1), top)


def shore(k, x, seed):
    """Shore power: the heavy cable on its reel, the plug in its rest."""
    with k.at(x=x):
        W, z0, z1 = 1.86, REAR, REAR + 1.02
        a, b = -W / 2, W / 2
        for s in (-1, 1):
            q = s * (W / 2 - .035)
            o = [(0, z0), (0, z1), (.95, z1), (2.05, z1 - .28), (2.05, z0)]
            k.prism_x(o, q - .035, q + .035, 'shell', PALE, caps=True)
        k.sheet(rect(a, 0, b, 2.05), z0 + .02, 'shell', SLATE)
        k.cbox((a - .01, 2.05, z0), (b + .01, 2.13, z1 - .24), 'graphite', IRON, .008, skip=('-z',))
        with below(k, 2.048, z1 - .36):
            k.sheet(rect(a + .14, -.022, b - .14, .022), .001, 'lamp', dim(DAY, .6))
            k.light('area', (0, 0, .012), (0, 0, 1), DAY, 26, size=W - .3, size_y=.044, spread=math.radians(165))
        drum(k, 0, 1.32, z0 + .50, .50, 1.46, .046, INK)
        # lower front: socket plate, plug, cable
        k.plate(rect(a + .075, .10, b - .075, .74), z1 - .04, .05, 'shell', PANEL, .006)
        text(k, '400 V', .10, SLATE, a + .16, .60, z1 - .04)
        for i in range(3):
            q = -.05 + i * .30
            plug(k, q, .40, z1 - .04, i != 1)
        k.tube(spline([(.25, .92, z0 + .92), (.27, .84, z1 + .02), (.27, .70, z1 + .14), (.25, .52, z1 + .22), (.25, .42, z1 + .20), (.25, .40, z1 + .12)], 3), .044, 'seal', RUBBER, n=12, caps=(False, False))
        k.block('shore power', (a, z0), (b, z1 + .2), 2.1)


def plug(k, x, y, z, covered):
    """Socket with its spring cover, or the plug sitting in it."""
    k.lathe((x, y, z), (0, 0, 1), [(.118, 0), (.118, .016), (.100, .018), (.100, .050), (.090, .050)], 'steel', DARK_ALLOY, n=16)
    hexes(k, (x, y, z + .014), (0, 0, 1), .109, 4, .007, turn=.5)
    if covered:
        k.lathe((x, y, z + .050), (0, 0, 1), [(.098, 0), (.098, .014), (0, .022)], 'shell', SLATE, n=16)
        k.box((x - .03, y + .088, z + .02), (x + .03, y + .12, z + .066), 'steel', ALLOY, skip=('-z',))
    else:
        k.lathe((x, y, z + .045), (0, 0, 1), [(.088, 0), (.088, .06), (.096, .062), (.096, .10), (.080, .12), (.050, .21)], 'shell', SLATE, n=16, cols=[ALLOY, ALLOY, OCHRE, SLATE, SLATE])


def pulpit(k, x, z, seed):
    """Operator's console, standing free in front of the plant."""
    with k.at(x, 0, z, ry=-.22):
        W = 1.10
        k.box((-W / 2 + .06, 0, -.22), (W / 2 - .06, .10, .16), 'graphite', INK, skip=('+y', '-y'))
        k.prism_x([(.10, -.28), (.10, .20), (.86, .20), (.92, .30), (.97, .30), (1.20, -.12), (1.20, -.28)], -W / 2, W / 2, 'shell', PANEL, caps=True)
        for s in (-1, 1):
            q = s * (W / 2 + .010)
            k.prism_x([(.08, -.30), (.08, .22), (.85, .22), (.91, .32), (.985, .32), (1.225, -.11), (1.225, -.30)], q - .012, q + .012, 'graphite', GRAPHITE, caps=True)
        k.plate(rect(-W / 2 + .05, .16, W / 2 - .05, .80), .204, .004, 'shell', PALE, .003)
        grip(k, -.10, .10, .72, .204, .030, .007)
        with k.frame((0, .97, .30), (1, 0, 0), (0, .23, -.42)):
            k.plate(rect(-W / 2 + .03, .04, W / 2 - .03, .45), .004, .004, 'gloss', INK, .002)
            for i, q in enumerate((-.27, .22)):
                with k.at(q, .28, .004):
                    ui(k, .44, .30, 'PLANT', seed + 9 + i)
            for i in range(9):
                q = -W / 2 + .10 + i * .095
                k.box((q, .062, .004), (q + .070, .100, .012), 'soft', SLATE if i else PALE, skip=('-z',))
            k.lathe((W / 2 - .10, .09, .004), (0, 0, 1), [(.036, 0), (.036, .012), (.020, .014), (.020, .030), (.034, .034), (.034, .046), (0, .050)], 'shell', OCHRE, n=14, cols=[GRAPHITE, GRAPHITE, STEEL, OCHRE, OCHRE, OCHRE])
        k.cyl((-W / 2 + .02, .92, .36), (W / 2 - .02, .92, .36), .013, 'alloy', ALLOY, n=10)
        for s in (-.4, .4):
            k.box((s - .01, .905, .29), (s + .01, .935, .36), 'alloy', DARK_ALLOY)
        k.block('console', (-W / 2, -.3), (W / 2, .36), 1.2)
