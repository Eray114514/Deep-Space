"""Parts shared by the work bays along the side walls.

Frames as in forge.py: X right, Y up, +Z towards the eye. Floor parts stand on
y = 0 of the bay, wall parts have their back at the given z. Sizes in metres.

The bays lie one step above the deck: the curb of the wall is the first step,
SILL is the second. Everything in a bay is drawn from its own floor; set SILL
to 0 if the opening is ever brought down to the deck.
"""
import random

from deckplan import *

SILL = .26
BACK = -4.85                     # rear wall of a bay
TAU = 2 * math.pi


def dice(*key):
    return random.Random('bay/' + '/'.join(map(str, key)))


def dim(col, f):
    return tuple(c * f for c in col)


# ---- curves

def spline(points, steps=6):
    """Catmull-Rom curve through 3D points."""
    p = [np.array(q, float) for q in points]
    p = [2 * p[0] - p[1]] + p + [2 * p[-1] - p[-2]]
    out = []
    for i in range(1, len(p) - 2):
        a, b, c, d = p[i - 1:i + 3]
        for s in range(steps):
            t = s / steps
            out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out + [p[-2]]


def hang(a, b, drop, steps=12):
    """A cable between two points, `drop` below their chord in the middle."""
    a, b = np.array(a, float), np.array(b, float)
    return [a + (b - a) * t - np.array([0, 4 * drop * t * (1 - t), 0]) for t in np.linspace(0, 1, steps + 1)]


def arc(x, y, r, a0, a1, n):
    return [(x + r * math.cos(a0 + (a1 - a0) * i / n), y + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


# ---- lettering

def text(k, body, size, col, x=0.0, y=0.0, z=0.0, align='l', spacing=1.05, font='light', fin='print', lift=.0012):
    """Lettering with a third of the usual polygons: its curves are cut into
    single steps, which is all that shows at arm's length."""
    key = (body, font, spacing)
    if key not in k._glyphs:
        import bpy
        from kit import FONTS
        curve = bpy.data.curves.new('glyphs', 'FONT')
        curve.body, curve.font, curve.size = body, FONTS[font](), 1.0
        curve.space_character, curve.align_x, curve.resolution_u = spacing, 'LEFT', 1
        obj = bpy.data.objects.new('glyphs', curve)
        bpy.context.scene.collection.objects.link(obj)
        seen = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        me = seen.to_mesh()
        pts = np.array([v.co[:] for v in me.vertices], float).reshape(-1, 3)
        faces = [tuple(f.vertices) for f in me.polygons]
        if faces:
            a, b, c = pts[list(faces[0][:3])]
            if np.cross(b - a, c - b)[2] < 0:
                faces = [f[::-1] for f in faces]
        seen.to_mesh_clear()
        bpy.data.objects.remove(obj)
        bpy.data.curves.remove(curve)
        k._glyphs[key] = (pts, faces)
    k.text(body, size, fin, col, font, align, spacing, lift, x, y, z)


# ---- openings

def sunk(k, outline, z, *rest):
    """Pocket behind an opening, its walls 2 mm inside those of the opening."""
    k.pocket(offset(outline, .002), z, *rest)


def louvre(k, x0, y0, x1, y1, z, **q):
    k.louvre(x0 + .002, y0 + .002, x1 - .002, y1 - .002, z, **q)


# ---- frames

@contextmanager
def on_left(k, w):
    """Side wall at x = -w. X runs into the bay from its front, Z to the middle."""
    with k.frame((-w, 0, 0), (0, 0, -1), (0, 1, 0)):
        yield


@contextmanager
def on_right(k, w):
    """Side wall at x = w. X runs from the rear (-4.85) to the front (0)."""
    with k.frame((w, 0, 0), (0, 0, 1), (0, 1, 0)):
        yield


@contextmanager
def below(k, y, z=0.0):
    """An underside at height y. X right, Y towards the eye."""
    with k.overhead(y, z):
        yield


# ---- fasteners and small hardware

def screw(k, x, y, z, r=.008, col=DARK_ALLOY):
    k.cyl((x, y, z - .001), (x, y, z + .0014), r, 'steel', col, n=8, caps=(False, True))
    k.sheet(circle(x, y, r * .5, 6), z + .0024, 'void', INK)


def screws(k, points, z, r=.008):
    for x, y in points:
        screw(k, x, y, z, r)


def corners(x0, y0, x1, y1, m):
    return [(x0 + m, y0 + m), (x1 - m, y0 + m), (x1 - m, y1 - m), (x0 + m, y1 - m)]


def hexes(k, centre, axis, radius, count, r=.016, fin='steel', col=ALLOY, turn=0.0, h=None):
    """A ring of hex heads standing on a flange."""
    u, v, w = k._basis(axis)
    c = np.asarray(centre, float)
    for i in range(count):
        t = TAU * (i + turn) / count
        p = c + (u * math.cos(t) + v * math.sin(t)) * radius
        k.cyl(p, p + w * (h or r * .8), r, fin, col, n=6, caps=(False, True))


def grip(k, x0, x1, y, z, stand=.040, r=.0075, fin='alloy', col=ALLOY):
    """Flat bar handle along X on a face at z."""
    t, e = r * 1.3, stand * .65
    line = [(x0, 0), (x0 + e, stand), (x1 - e, stand), (x1, 0), (x1 - t * 1.6, 0), (x1 - e - t * .5, stand - t), (x0 + e + t * .5, stand - t), (x0 + t * 1.6, 0)]
    pts = [(a, y - r, z + b) for a, b in line] + [(a, y + r, z + b) for a, b in line]
    ends = [(0, 1, 6, 7), (1, 2, 5, 6), (2, 3, 4, 5)]
    k.mesh(pts, [(i, i + 1, 9 + i, 8 + i) for i in (0, 1, 2, 4, 5, 6)] + ends + [tuple(8 + i for i in reversed(f)) for f in ends], fin, col)


def grip_y(k, x, y0, y1, z, stand=.040, r=.0075, fin='alloy', col=ALLOY):
    with k.frame((x, 0, z), (0, 1, 0), (-1, 0, 0)):
        grip(k, y0, y1, 0, 0, stand, r, fin, col)


def hinge(k, x, y, z, h=.10, r=.009):
    """Lift-off hinge on a vertical joint."""
    k.cyl((x, y - h / 2, z + r * .6), (x, y + h / 2, z + r * .6), r, 'steel', DARK_ALLOY, n=8)
    k.cyl((x, y - .001, z + r * .6), (x, y + .002, z + r * .6), r * 1.12, 'steel', ALLOY, n=8, caps=(False, False))


def lamp_dot(k, x, y, z, col=ICE, r=.006):
    k.cyl((x, y, z), (x, y, z + .003), r * 1.5, 'alloy', DARK_ALLOY, n=10, caps=(False, True))
    k.sheet(circle(x, y, r, 10), z + .0042, 'signal', col)


def castor(k, x, z, r=.075, turn=0.0, top=None):
    """Swivel castor. `top` is the underside it carries."""
    top = top or r * 2 + .05
    with k.at(x, 0, z, ry=turn):
        w, b = r * .26, -r * .35
        k.lathe((-w, r, b), (1, 0, 0), [(r * .94, 0), (r, r * .06), (r, 2 * w - r * .06), (r * .94, 2 * w)], 'seal', RUBBER, n=14)
        for s in (-1, 1):
            for q, e, fin, col in ((.94, 0, 'seal', RUBBER), (.62, .0015, 'alloy', DARK_ALLOY)):
                k.face([(s * (w + e), r + r * q * math.cos(t), b + r * q * math.sin(t)) for t in np.arange(14) * TAU / 14], (s, 0, 0), fin, col)
        f = w + .006
        for s in (-1, 1):
            k.prism_x([(r * .82, b - r * .2), (r * .82, b + r * .2), (top - .012, r * .5), (top - .012, -r * .5)], *sorted((s * f, s * (f + .006))), 'alloy', DARK_ALLOY, caps=True)
        k.box((-f - .006, top - .014, -r * .55), (f + .006, top, r * .55), 'alloy', DARK_ALLOY, skip=('+y',))


def foot(k, x, z, top, r=.035, col=DARK_ALLOY):
    """Levelling foot."""
    k.lathe((x, 0, z), (0, 1, 0), [(r, 0), (r, .010), (r * .45, .024), (r * .32, .024), (r * .32, top)], 'steel', col, n=14)


# ---- floor, front edge, ramp

def floor(k, w, cols=4, tone=DECK_PALE, rows=(2.35,), ramps=()):
    """Raised floor of the bay: plates with open joints, the nosing of the
    front edge, an anti-slip strip on the step under it."""
    ys = [.11, *rows, -BACK - .01]
    xs = np.linspace(-w, w, cols + 1)
    with k.lying():
        k.field([rect(a, c, b, d) for c, d in zip(ys, ys[1:]) for a, b in zip(xs, xs[1:])], .014, .011, 'deck', tone, gap=.012, bevel=.004)
        k.plate(rect(-w + .002, -.022, w - .002, .100), .016, .014, 'alloy', DARK_ALLOY, .005)
        k.sheet(rect(-w + .06, .020, w - .06, .072), .0185, 'seal', RUBBER)
    if SILL:
        with k.lying(0, .163 - SILL):
            cuts = [-w] + [v for r in sorted(ramps) for v in r] + [w]
            for a, b in zip(cuts[::2], cuts[1::2]):
                k.sheet(rect(a + .06, -.215, b - .06, -.165), 0, 'seal', RUBBER)
        for a, b in ramps:
            ramp(k, a, b)


def ramp(k, x0, x1, reach=1.62):
    """Hinged ramp from the deck to the bay floor, over the curb."""
    top, y0 = .012, .012 - SILL
    z0, z1 = .02, reach
    k.quad((x0, y0, z1), (x1, y0, z1), (x1, top, z0), (x0, top, z0), 'tread', DARK_ALLOY)
    k.box((x0, -SILL, z1), (x1, y0, z1 + .012), 'steel', ALLOY, only=['+z', '+y'])
    for x, s in ((x0, -1), (x1, 1)):
        a, b = sorted((x, x + s * .045))
        k.prism_x([(-SILL, z1 + .012), (y0 + .022, z1 + .012), (top + .034, z0 + .01), (top + .034, -.02), (-SILL, -.02)], a, b, 'graphite', GRAPHITE, caps=True)
    n = max(3, round((x1 - x0) / .5))
    for i in range(n):
        a = x0 + (x1 - x0) * (i + .06) / n
        k.cyl((a, top + .006, z0 - .004), (a + (x1 - x0) * .88 / n, top + .006, z0 - .004), .015, 'steel', DARK_ALLOY, n=12)


# ---- walls and ceiling

def wall(k, x0, x1, ys, parts, tones, gap=.014, z=None, backing=True, t=.05):
    """The rear wall in plates. `ys` are the heights of the level joints,
    `parts[row]` the shares of the row, `tones[row]` its colour."""
    z = BACK + .05 if z is None else z
    for r, (a, b) in enumerate(zip(ys, ys[1:])):
        cells = [rect(p, a, q, b) for p, q in split(x0, x1, parts[r])]
        k.field(cells, z, t, 'shell', tones[r], gap=gap, bevel=.007)
    if backing:
        k.sheet(rect(x0, ys[0], x1, ys[-1]), z - t + .002, 'graphite', INK)


def skirting(k, x0, x1, z=None, h=.12):
    z = BACK + .05 if z is None else z
    k.box((x0, 0, z - .04), (x1, h, z - .012), 'graphite', GRAPHITE, only=['+z', '+y'])


def lining(k, w, tones=(SLATE, SLATE), top=6.05, mid=3.55, front=.55):
    """Plates on the two side walls, a clear margin behind the front frame."""
    for on, lo, hi in ((on_left, front, 4.80), (on_right, -4.80, -front)):
        with on(k, w):
            m = (lo + hi) / 2
            cells = [rect(lo, .12, m, mid), rect(m, .12, hi, mid), rect(lo, mid + .10, hi, top)]
            k.field(cells, .045, .044, 'shell', [tones[0], tones[0], tones[1]], gap=.014, bevel=.007)


def light_bar(k, x0, x1, y, z, power, top, col=DAY, gain=.8, w=.11, up=.45):
    """Slim suspended luminaire along X, open to below."""
    s = [(y + .02, z - w / 2), (y + .055, z - w / 2 + .012), (y + .075, z - w / 4), (y + .075, z + w / 4), (y + .055, z + w / 2 - .012), (y + .02, z + w / 2), (y, z + w / 2 - .008), (y, z - w / 2 + .008)]
    k.prism_x(s, x0, x1, 'graphite', GRAPHITE, caps=True)
    with below(k, y - .001, z):
        # a diffuser with a side to it: from across the deck the lamp is seen
        # almost edge on, and a flat one would break up into dashes
        k.box((x0 + .05, -w * .36, 0), (x1 - .05, w * .36, .085), 'lamp', dim(col, gain), only=['+x', '-x', '+y', '-y', '+z'])
        k.light('area', ((x0 + x1) / 2, 0, .1), (0, 0, 1), col, power, size=x1 - x0 - .1, size_y=w * .66, spread=math.radians(165))
    if up:
        # the upper side lights the services and the wall over it
        with k.lying(0, y + .0762, z):
            k.sheet(rect(x0 + .05, -w * .22, x1 - .05, w * .22), 0, 'lamp', dim(col, gain * .5))
            k.light('area', ((x0 + x1) / 2, 0, .015), (0, .35, 1), col, power * up, size=x1 - x0 - .1, size_y=w * .44, spread=math.radians(170))
    n = max(2, round((x1 - x0) / 2.6) + 1)
    for i in range(n):
        x = x0 + .35 + (x1 - x0 - .7) * i / (n - 1)
        k.cyl((x, y + .07, z), (x, top, z), .006, 'steel', DARK_ALLOY, n=8, caps=(False, False))


def duct(k, x0, x1, y, z, w=.72, h=.42, pitch=2.2, outlets=(), col=SLATE):
    """Rectangular air duct along X with flanged joints; outlets below."""
    c = .05
    s = [(y - h / 2, z - w / 2), (y - h / 2, z + w / 2 - c), (y - h / 2 + c, z + w / 2), (y + h / 2 - c, z + w / 2), (y + h / 2, z + w / 2 - c), (y + h / 2, z - w / 2)]
    k.prism_x(s, x0, x1, 'shell', col, caps=True)
    n = max(1, round((x1 - x0) / pitch))
    f = [(a + (.022 if a > y else -.022), b + (.022 if b > z else -.022)) for a, b in s]
    for i in range(1, n):
        x = x0 + (x1 - x0) * i / n
        k.prism_x(f, x - .022, x + .022, 'graphite', GRAPHITE, caps=True)
    for x in outlets:
        with k.at(x, y - h / 2 + .08, z + w / 2, rx=0):
            k.plate(rect(-.34, -.05, .34, .19), .014, .014, 'alloy', DARK_ALLOY, .004, [rect(-.31, -.02, .31, .16)])
            louvre(k, -.31, -.02, .31, .16, .010, pitch=.036, depth=.012, blade=.003)


def tray(k, x0, x1, y, z, w=.34, cables=5, seed=0, hangers=None):
    """Cable tray along X seen from below and in front, with cables in it."""
    r = dice('tray', seed, round(x0, 2))
    k.prism_x([(y + .07, z + w / 2), (y, z + w / 2), (y, z - w / 2), (y + .07, z - w / 2), (y + .07, z - w / 2 + .004), (y + .004, z - w / 2 + .004), (y + .004, z + w / 2 - .004), (y + .07, z + w / 2 - .004)], x0, x1, 'alloy', DARK_ALLOY, caps=True)
    at = z + w / 2 - .035
    for i in range(cables):
        d = r.choice((.013, .017, .022))
        k.cyl((x0 - .02, y + .012 + d + r.random() * .02, at), (x1 + .02, y + .012 + d + r.random() * .02, at), d, 'seal', RUBBER if i % 3 else GRAPHITE, n=8, caps=(False, False))
        at -= w / cables * .92
    if hangers:
        n = max(2, round((x1 - x0) / 2.4))
        for i in range(n):
            x = x0 + (x1 - x0) * (i + .5) / n
            for s in (-1, 1):
                k.cyl((x, y - .01, z + s * (w / 2 + .012)), (x, hangers, z + s * (w / 2 + .012)), .007, 'steel', DARK_ALLOY, n=8, caps=(False, False))
            k.box((x - .02, y - .03, z - w / 2 - .03), (x + .02, y - .002, z + w / 2 + .03), 'graphite', GRAPHITE)


def pipe(k, pts, r, col=DARK_ALLOY, fin='alloy', bend=None, n=16, steps=4, flanges=()):
    """Pipe with bends; `flanges` are (point, axis) of its joints."""
    k.tube(pts, r, fin, col, n=n, bend=r * 2.6 if bend is None else bend, steps=steps, caps=(False, False))
    for p, axis in flanges:
        flange(k, p, axis, r)


def flange(k, p, axis, r, bolts=8, col=ALLOY, t=.018, n=16):
    """A bolted pipe joint: two discs, heads on the side of `axis`."""
    a = unit3(axis)
    p = np.asarray(p, float)
    R = r + .036 + r * .25
    k.lathe(p - a * (t + .001), a, [(r, 0), (R, 0), (R, t), (R - .006, t), (R - .006, t + .002), (R, t + .002), (R, 2 * t + .002), (r, 2 * t + .002)], 'steel', col, n=n)
    hexes(k, p + a * (t + .001), a, (R + r) / 2 + .002, bolts, .0085, col=DARK_ALLOY)


def unit3(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


# ---- displays

def ui(k, W, H, page, seed=0):
    """What a display shows until live pictures replace it. Few flat shapes,
    dim enough to stay behind the work light."""
    r = dice('ui', page, seed)
    z = .0012
    blue, white, amber = dim(ICE, .30), dim((.8, .9, 1), .34), dim(AMBER, .34)
    m = min(W, H) * .07
    x0, x1, y0, y1 = -W / 2 + m, W / 2 - m, -H / 2 + m, H / 2 - m
    t = max(.0012, H * .006)

    def bar(a, b, c, d, col=blue):
        k.sheet(rect(a, b, c, d), z, 'signal', col)
    bar(x0, y1 - H * .055, x0 + (x1 - x0) * .30, y1 - H * .015, white)
    bar(x1 - (x1 - x0) * .12, y1 - H * .055, x1, y1 - H * .015)
    bar(x0, y1 - H * .095, x1, y1 - H * .095 + t)
    top = y1 - H * .15
    mid = x0 + (x1 - x0) * .60
    kind = r.randrange(3)
    if kind == 0:                                 # a part in section, two rings and an axis
        cx, cy, R = (x0 + mid) / 2, (y0 + top) / 2, min(mid - x0, top - y0) * .46
        for f in (1, .62, .24):
            a, b = circle(cx, cy, R * f, 20), circle(cx, cy, R * f - t * 1.6, 20)
            k.band(a, b, z, z, 'signal', blue)
        bar(cx - R * 1.12, cy - t / 2, cx + R * 1.12, cy + t / 2, white)
        bar(cx - t / 2, cy - R * 1.12, cx + t / 2, cy + R * 1.12, white)
    elif kind == 1:                               # columns
        n = 14
        for i in range(n):
            v = .25 + .7 * abs(math.sin(i * .55 + r.random() * .5))
            a = x0 + (mid - x0) * i / n
            bar(a, y0, a + (mid - x0) / n * .62, y0 + (top - y0) * v, amber if i == 9 else blue)
    else:                                         # trend
        for g in range(3):
            y = y0 + (top - y0) * g / 2
            bar(x0, y - t / 4, mid, y + t / 4, dim(ICE, .10))
        v = .5
        for i in range(14):
            w = min(.95, max(.08, v + (r.random() - .45) * .22))
            a, b = x0 + (mid - x0) * i / 14, x0 + (mid - x0) * (i + 1) / 14
            ya, yb = y0 + (top - y0) * v, y0 + (top - y0) * w
            k.sheet([(a, ya - t * .8), (b, yb - t * .8), (b, yb + t * .8), (a, ya + t * .8)], z, 'signal', white)
            v = w
    n = 6
    for i in range(n):
        y = top - (top - y0) * (i + .7) / n
        q = mid + (x1 - mid) * .12
        bar(q, y, q + (x1 - q) * (.35 + .3 * r.random()), y + H * .018, dim(ICE, .16))
        bar(x1 - (x1 - q) * .20, y, x1, y + H * .018, amber if r.random() < .14 else white)


def monitor(k, x, y, z, W, H, page, tilt=0.0, turn=0.0, seed=0, shell=True):
    """Flat display, its glass centred on (x, y, z)."""
    with k.at(x, y, z, ry=turn, rx=-tilt):
        o = cut(-W / 2, -H / 2, W / 2, H / 2, .006)
        k.plate(offset(o, -.0025), -.0006, .012, 'alloy', DARK_ALLOY, .0015, [o])
        k.sheet(o, 0, 'gloss', INK)
        if shell:
            k.box((-W / 2, -H / 2, -.0145), (W / 2, H / 2, -.0125), 'graphite', GRAPHITE, only=['-z'])
            k.box((-W * .34, -H * .30, -.048), (W * .34, H * .30, -.013), 'graphite', GRAPHITE, skip=('+z',))
        ui(k, W, H, page, seed)


def swing(k, x, y, z, reach, z_wall, col=DARK_ALLOY):
    """Two-link arm from a wall plate at (x, y, z_wall) to the back of a
    display at (x + reach, y, z)."""
    k.plate(rect(x - .05, y - .11, x + .05, y + .11), z_wall + .014, .014, 'alloy', col, .003)
    screws(k, [(x, y - .085), (x, y + .085)], z_wall + .014, .008)
    elbow = np.array([x + reach * .5 - .16, y, (z + z_wall) / 2 + .10])
    a, b = np.array([x, y, z_wall + .05]), np.array([x + reach, y, z - .06])
    for p, q in ((a, elbow), (elbow, b)):
        k.rhs(p, q, .030, .055, 'graphite', GRAPHITE)
    for p in (a, elbow, b):
        k.cyl(p - np.array([0, .042, 0]), p + np.array([0, .042, 0]), .030, 'alloy', col, n=12)
    k.box((x + reach - .05, y - .05, z - .065), (x + reach + .05, y + .05, z - .046), 'alloy', col)


def keypad(k, x, y, z, w=.16, h=.24, rows=4, cols=3, lit=()):
    """Black touch face with a few machined keys."""
    k.plate(rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2), z + .010, .010, 'graphite', GRAPHITE, .003)
    pw, ph = (w - .03) / cols, (h - .03) / rows
    for j in range(rows):
        for i in range(cols):
            a, b = x - w / 2 + .015 + i * pw, y - h / 2 + .015 + j * ph
            k.box((a + .003, b + .003, z + .009), (a + pw - .003, b + ph - .003, z + .014), 'soft', SLATE, skip=('-z',))
            if (i, j) in lit:
                k.sheet(rect(a + pw * .3, b + ph * .72, a + pw * .7, b + ph * .72 + .0025), z + .0152, 'signal', lit[(i, j)] if isinstance(lit, dict) else ICE)


# ---- furniture

def drawers(k, x0, x1, y0, heights, z, col=PANEL, ajar=(), locks=True, depth=.62, tags=True):
    """Drawer fronts from y0 up; each has an extruded grip along its top edge.
    `ajar` maps a drawer to how far it stands open. Returns the top."""
    y = y0
    for i, h in enumerate(heights):
        out = dict(ajar).get(i, 0) if ajar else 0
        f = z + out
        a, b, t = x0 + .003, x1 - .003, y + h
        k.plate(rect(a, y + .003, b, t - .026), f, .018, 'shell', col, .0025, edge=('graphite', INK))
        k.prism_x([(t - .024, f - .010), (t - .024, f + .009), (t - .019, f + .012), (t - .008, f - .004), (t - .008, f - .010)], a, b, 'alloy', ALLOY)
        k.sheet(rect(x0, t - .028, x1, t), z - .0185, 'graphite', INK)
        if tags and h > .085:
            k.sheet(rect(a + .030, t - .066, a + .105, t - .040), f + .0012, 'print', PALE if col[0] < .2 else SLATE)
        if out:
            k.box((a + .012, y + .02, z - .02), (b - .012, t - .03, f - .018), 'alloy', DARK_ALLOY, only=['+x', '-x', '-y'])
            with k.lying(0, y + .035):
                k.sheet(rect(a + .012, -f + .018, b - .012, -z + .02), 0, 'soft', CLOTH)
        y = t
    return y


def cabinet(k, x0, x1, y0, y1, z0, z1, col=SLATE, plinth=.08):
    """Carcass of a cabinet: sides and top; the front is left to its doors."""
    k.cbox((x0, y0 + plinth, z0), (x1, y1, z1 - .021), 'graphite', col, .004, skip=('-z', '-y', '+z'))
    k.box((x0 + .02, y0, z0), (x1 - .02, y0 + plinth, z1 - .06), 'graphite', INK, only=['+z', '+x', '-x'])


def door(k, x0, x1, y0, y1, z, col=PANEL, left=True, vent=False):
    """Flush cabinet door with a recessed pull and lift-off hinges."""
    o = rect(x0 + .003, y0 + .003, x1 - .003, y1 - .003)
    px = x1 - .055 if left else x0 + .055
    ym = min(y1 - .22, max(y0 + .22, 1.05)) if y1 - y0 > .5 else (y0 + y1) / 2
    pull = rounded(px - .018, ym - .075, px + .018, ym + .075, .008, 3)
    holes = [pull]
    if vent:
        v = rect(x0 + .10, y1 - .20, x1 - .10, y1 - .08)
        holes.append(v)
        louvre(k, v[0][0], v[0][1], v[2][0], v[2][1], z - .004, pitch=.024, depth=.012, blade=.003)
    k.plate(o, z, .020, 'shell', col, .003, holes, edge=('graphite', INK))
    k.sheet(offset(pull, -.002), z - .018, 'graphite', INK)
    k.plate(rounded(px - .013, ym - .070, px + .002, ym + .070, .005, 3), z - .002, .012, 'alloy', ALLOY, .002)
    hx = x0 + .004 if left else x1 - .004
    for y in (y0 + .16, y1 - .16) if y1 - y0 > .6 else ():
        hinge(k, hx, y, z, .07, .007)


def top_plate(k, x0, x1, y, z0, z1, t=.040, col=SLATE, fin='shell'):
    """Worktop with a thin machined front edge."""
    k.prism_x([(y - t, z0), (y - t, z1 - .02), (y - t + .008, z1 - .012), (y - .006, z1 - .012), (y, z1 - .018), (y, z0)], x0, x1, fin, col, caps=True)
    k.prism_x([(y - t + .010, z1 - .012), (y - t + .010, z1 - .003), (y - t + .013, z1), (y - .009, z1), (y - .006, z1 - .003), (y - .006, z1 - .012)], x0, x1, 'alloy', ALLOY, caps=True)


def outlet(k, x, y, z, live=True):
    """Power socket on a supply rail."""
    k.plate(cut(x - .026, y - .026, x + .026, y + .026, .005), z + .004, .004, 'graphite', GRAPHITE, 0)
    k.sheet(circle(x, y, .017, 10), z + .0052, 'void', INK)
    for a in (-.006, .006):
        k.sheet(rect(x + a - .0015, y - .005, x + a + .0015, y + .005), z + .0064, 'steel', ALLOY)
    if live:
        k.sheet(rect(x + .012, y + .0185, x + .022, y + .0215), z + .0052, 'signal', dim(ICE, .8))


def stool(k, x, z, turn=0.0, h=.66):
    with k.at(x, 0, z, ry=turn):
        for i in range(5):
            t = TAU * i / 5
            c, s = math.cos(t), math.sin(t)
            k.rhs((c * .03, .085, s * .03), (c * .27, .066, s * .27), .034, .026, 'alloy', DARK_ALLOY, caps=(False, True))
            k.cyl((c * .26 - s * .012, .030, s * .26 + c * .012), (c * .26 + s * .012, .030, s * .26 - c * .012), .030, 'seal', RUBBER, n=10)
        k.cyl((0, .05, 0), (0, .32, 0), .030, 'graphite', GRAPHITE, n=12)
        k.cyl((0, .32, 0), (0, h - .05, 0), .017, 'steel', STEEL, n=12, caps=(False, False))
        k.tube([(.20 * math.cos(a), .27, .20 * math.sin(a)) for a in np.linspace(0, TAU, 13)], .009, 'steel', ALLOY, n=4, caps=(False, False))
        for i in range(3):
            t = TAU * i / 3
            k.cyl((0, .27, 0), (.20 * math.cos(t), .27, .20 * math.sin(t)), .007, 'steel', ALLOY, n=6, caps=(False, False))
        k.lathe((0, h - .06, 0), (0, 1, 0), [(.05, 0), (.155, .012), (.170, .030), (.165, .050), (.145, .060), (0, .056)], 'soft', CLOTH, n=16)


def trolley(k, x, z, turn=0.0, w=.82, d=.48, h=.92, col=PALE, seed=0, load=True):
    """Tool trolley: five drawers, a rubber top with a rim, push bar, castors."""
    with k.at(x, 0, z, ry=turn):
        base = .17
        for a in (-1, 1):
            for b in (-1, 1):
                castor(k, a * (w / 2 - .08), b * (d / 2 - .08), .062, turn=a * b * .7 + seed, top=base)
        k.cbox((-w / 2, base, -d / 2), (w / 2, h - .03, d / 2 - .020), 'shell', col, .006)
        drawers(k, -w / 2 + .03, w / 2 - .03, base + .02, (.19, .15, .11, .11, .11), d / 2, SLATE)
        k.cbox((-w / 2 - .012, h - .034, -d / 2 - .012), (w / 2 + .012, h, d / 2 + .012), 'graphite', GRAPHITE, .008)
        with k.lying(0, h):
            k.plate(rect(-w / 2 + .02, -d / 2 + .02, w / 2 - .02, d / 2 - .02), .003, .003, 'seal', RUBBER, .001)
        with k.frame((w / 2 + .001, 0, 0), (0, 0, -1), (0, 1, 0)):
            grip(k, -d / 2 + .05, d / 2 - .05, h - .10, 0, .055, .011)
        for s in (-1, 1):
            k.box((s * (w / 2 + .010) - .012, base + .02, d / 2 - .035), (s * (w / 2 + .010) + .012, base + .06, d / 2 - .005), 'seal', RUBBER)
        if load:
            r = dice('trolley', seed)
            case(k, -.20 + r.random() * .04, h + .003, -.02, .34, .11, .26, SLATE, turn=.1)
            with k.at(.20, h + .003, .05, ry=.4):
                k.cyl((0, .022, -.10), (0, .022, .13), .021, 'steel', STEEL, n=12)
                k.cyl((0, .022, .13), (0, .022, .16), .030, 'steel', DARK_ALLOY, n=6)


def case(k, x, y, z, w, h, d, col=SLATE, turn=0.0, lid=.36):
    """Equipment case: chamfered shell, lid joint, two draw latches, a handle."""
    with k.at(x, y, z, ry=turn):
        c = min(.012, h * .1)
        j = h * (1 - lid)
        k.cbox((-w / 2, 0, -d / 2), (w / 2, j - .002, d / 2), 'shell', col, c, skip=('-y',))
        k.cbox((-w / 2, j + .002, -d / 2), (w / 2, h, d / 2), 'shell', col, c)
        k.box((-w / 2 + .004, j - .006, -d / 2 + .004), (w / 2 - .004, j + .006, d / 2 - .004), 'graphite', INK, skip=('-y', '+y'))
        for s in (-1, 1):
            q = s * w * .30
            k.box((q - .020, j - .034, d / 2), (q + .020, j + .022, d / 2 + .007), 'alloy', ALLOY, skip=('-z',))
            k.sheet(rect(q - .012, j - .030, q + .012, j - .018), d / 2 + .0085, 'graphite', INK)
            if h > .4:
                # corner guards of the large size
                for e in (-1, 1):
                    u, v = sorted((s * (w / 2 + .006), s * (w / 2 - .055)))
                    o, p = sorted((e * (d / 2 + .006), e * (d / 2 - .055)))
                    k.box((u, 0, o), (v, h + .006, p), 'graphite', IRON_PALE, skip=('-y',))
        if w > .3:
            grip(k, -.065, .065, j - h * .18, d / 2, .022, .006, 'seal', RUBBER)
        if h > .25:
            k.sheet(rect(-w * .16, j + h * .08, w * .16, j + h * .22), d / 2 + .0012, 'print', PALE)


def tablet(k, x, y, z, turn=0.0, page='WORK ORDER', seed=3):
    """A slate lying on a surface."""
    with k.at(x, y, z, ry=turn):
        with k.lying():
            o = cut(-.135, -.095, .135, .095, .008)
            k.plate(o, .009, .009, 'graphite', GRAPHITE, .002)
            k.sheet(offset(o, .006), .0105, 'gloss', INK)
            with k.at(z=.0105):
                ui(k, .25, .17, page, seed)


def cup(k, x, y, z, col=PALE):
    k.lathe((x, y, z), (0, 1, 0), [(.031, 0), (.038, .108), (.035, .110), (.033, .085), (0, .085)], 'shell', col, n=16)
    k.lathe((x, y, z), (0, 1, 0), [(.0340, .022), (.0372, .060)], 'seal', RUBBER, n=16)


def crate(k, x, y, z, w, h, d, col=SLATE, turn=0.0, label=True):
    """Stackable transport box, cheap enough for a full shelf: skids, a lid,
    two hoops, a label."""
    with k.at(x, y, z, ry=turn):
        b = min(.05, h * .12)
        k.cbox((-w / 2, b, -d / 2), (w / 2, h, d / 2), 'shell', col, .012, skip=('-z', '-y'))
        for s in (-1, 1):
            k.box((s * w * .34 - .05, 0, -d / 2 + .02), (s * w * .34 + .05, b, d / 2 - .015), 'graphite', INK, only=['+z', '+x', '-x'])
            k.box((s * w * .34 - .018, b, d / 2 - .01), (s * w * .34 + .018, h + .004, d / 2 + .0062), 'graphite', GRAPHITE, only=['+z', '+y'])
        j = h - min(.09, h * .25)
        k.sheet(rect(-w * .315, j - .003, w * .315, j + .003), d / 2 + .0022, 'graphite', INK)
        if label:
            q = min(.11, w * .2)
            k.sheet(rect(-q, j - .03 - q * .9, q, j - .03), d / 2 + .0022, 'print', PALE if col[0] < .2 else SLATE)


def hook(k, x, y, z, s=1.0):
    p = [(0, 0), (0, -.045), (.022, -.075), (.040, -.105), (.036, -.145), (.008, -.166), (-.026, -.155), (-.040, -.125), (-.036, -.105)]
    pts = spline([(x + a * s, y + b * s, z) for a, b in p], 2)
    k.tube(pts, .0115 * s, 'steel', ALLOY, n=8)
    k.cyl((x, y + .02 * s, z), (x, y - .03 * s, z), .020 * s, 'steel', DARK_ALLOY, n=12)
    k.box((x - .037 * s, y - .108 * s, z - .005), (x + .010 * s, y - .060 * s, z - .001), 'alloy', DARK_ALLOY)
