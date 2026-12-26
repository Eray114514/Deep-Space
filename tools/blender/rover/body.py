"""ARGALI bodywork. Metres, nose at -Y, up +Z; starboard half drawn, x >= 0.

One tumblehome plane runs from the doors to the tail. The cab is a faceted
glasshouse on a flat belt line; four wheel housings hang off the belt and carry
lamps and lockers. Everything outside is fitted plate (plating.py).
"""
from form import *
from plating import Plating, shade

BELT = 1.55
AXLE = (-2.25, .85, 2.25)
WHEEL = .62
BUMP, DROOP = .16, .34


def wall(z):
    """Half breadth of the side plane."""
    return 1.22-(z-BELT)*.345


def inset(points, d):
    """A flat outline drawn in by d."""
    pts = [V(p) for p in points]
    n = V((0, 0, 0))
    for a, b in zip(pts, pts[1:]+pts[:1]):
        n += a.cross(b)
    n.normalize()
    out = []
    for a, b, c in zip(pts[-1:]+pts[:-1], pts, pts[1:]+pts[:1]):
        e, f = (b-a).normalized(), (c-b).normalized()
        m, k = n.cross(e), n.cross(f)
        s = (m+k).normalized()
        out.append(b+s*(d/max(.3, s.dot(m))))
    return out


def chamfer(points, d):
    """Cut the corners of a flat outline."""
    pts = [V(p) for p in points]
    out = []
    for a, b, c in zip(pts[-1:]+pts[:-1], pts, pts[1:]+pts[:1]):
        out += [b+(a-b).normalized()*min(d, (a-b).length*.4), b+(c-b).normalized()*min(d, (c-b).length*.4)]
    return out


def seen(axis, points):
    drop = {'x': (1, 2), 'y': (0, 2), 'z': (0, 1)}[axis]
    return [(p[drop[0]], p[drop[1]]) for p in points]


def oct_(cx, cy, w, h, c):
    """Rectangle with cut corners, w by h."""
    w, h = w/2, h/2
    return [(cx-w+c, cy-h), (cx+w-c, cy-h), (cx+w, cy-h+c), (cx+w, cy+h-c),
            (cx+w-c, cy+h), (cx-w+c, cy+h), (cx-w, cy+h-c), (cx-w, cy-h+c)]


# ---- cab ------------------------------------------------------------------
# W: the post of the screen, set far enough out to leave the driver the road ahead.
C0, W0, A0 = V((0, -2.66, BELT)), V((.88, -2.66, BELT)), V((1.17, -2.02, BELT))
C1 = V((0, -1.752, 2.42))
W1 = V((.7224, -1.752, 2.42))
A1 = W1+(A0-W0)*.68
HOOD = V((.70, -2.66, BELT))                 # where the hood ends beside the housings
D0, D1 = V((wall(BELT), -1.55, BELT)), V((wall(BELT), -.03, BELT))
T1 = V((A1.x, -.08, 2.42))
WALL = lambda y, z: V((wall(z), y, z))
E1, E2 = WALL(.34, BELT), V((A1.x, .24, 2.42))
F0, G0, H0, I0 = WALL(.66, 2.0), WALL(2.78, 2.0), WALL(3.02, 1.72), WALL(3.02, BELT)
F1, G1, H1 = V((.955, .72, 2.085)), V((.955, 2.73, 2.085)), V((1.06, 3.035, 1.70))
E3 = V((.79, .22, 2.50))

PANES = {'screen': ([C0, W0, W1, V((0, C1.y, C1.z))], 'y'),
         'corner': ([W0, A0, A1, W1], 'y'),
         'quarter': ([A0, D0, A1], 'x')}
DOOR_UP = [D0, D1, T1, A1]
DOOR_LOW = [V((1.165, -1.47, .985)), V((1.165, -.075, .985))]


def cab():
    p = Plating('Cab', (0, -1.1, 1.8), mesh, fold=.012)
    whole = [V((-W0.x, W0.y, W0.z)), V((-W1.x, W1.y, W1.z)), W1, C1, V((-W1.x, W1.y, W1.z))]
    p.facet('screen', [C0, W0, W1, C1], 'graphite', 'glasshouse', screws=False)
    p.facet('corner', [W0, A0, A1, W1], 'graphite', 'glasshouse', screws=False)
    p.facet('quarter', [A0, D0, A1], 'graphite', 'glasshouse', screws=False)
    # openings: the screen is drawn to the centreline, so its hole runs over it
    hole = inset([V((-W0.x, W0.y, W0.z)), W0, W1, V((-W1.x, W1.y, W1.z))], -.05)
    if (hole[1]-W0).length > .2 or hole[1].z < W0.z:
        hole = inset([V((-W0.x, W0.y, W0.z)), W0, W1, V((-W1.x, W1.y, W1.z))], .05)
    glass = {}
    for key, pts, axis, d in (('corner', [W0, A0, A1, W1], 'y', .044), ('quarter', [A0, D0, A1], 'x', .040)):
        q = _inward(pts, d)
        glass[key] = q
        p.hole(key, axis, seen(axis, q))
    q = _inward([V((-W0.x, W0.y, W0.z)), W0, W1, V((-W1.x, W1.y, W1.z))], .046)
    glass['screen'] = q
    p.hole('screen', 'y', seen('y', q))
    p.finish()
    for key, q in glass.items():
        for s in (SIDES if key != 'screen' else (1,)):
            pane(key, [V((s*a.x, a.y, a.z)) for a in q])


def _inward(pts, d):
    a = inset(pts, d)
    c = sum(pts, V((0, 0, 0)))/len(pts)
    b = inset(pts, -d)
    size = lambda q: sum((p-c).length for p in q)
    return a if size(a) < size(b) else b


def pane(key, q, sink=.009, frit=.03):
    """A laminate set below the frame: seal, black border, clear middle."""
    n = (q[1]-q[0]).cross(q[2]-q[1]).normalized()
    mid = sum(q, V((0, 0, 0)))/len(q)
    if n.dot(mid-V((0, -1.1, 1.8))) < 0:
        n, q = -n, q[::-1]
    low = [a-n*sink for a in q]
    inner = _inward(low, frit)
    k = len(q)
    lip = [a-n*(sink-.004) for a in q]
    seal = _inward(lip, .010)
    mesh('Glazing | seal', lip+seal+_inward(low, .013), [(i, (i+1) % k, (i+1) % k+k, i+k) for i in range(k)]
         + [(i+k, (i+1) % k+k, (i+1) % k+2*k, i+2*k) for i in range(k)], 'rubber', fix=False)
    mesh('Glazing | border', low+inner, [(i, (i+1) % k, (i+1) % k+k, i+k) for i in range(k)], 'frit', fix=False)
    mesh('Glazing | '+key, inner, [tuple(range(k))], 'glass', fix=False)


def roof():
    p = Plating('Roof', (0, -.8, 2.3), mesh, fold=.012)
    ring = lambda z, g, f: [V((0, C1.y-f, z)), V((W1.x+g*.55, W1.y-f*.92, z)), V((A1.x+g, A1.y-g*1.1, z)),
                            V((A1.x+g, .21, z))]
    a, b = ring(2.425, .034, .085), ring(2.505, .046, .105)
    t = [V((0, -1.58, 2.588)), V((.60, -1.53, 2.588)), V((.745, -1.20, 2.588)), V((.745, .14, 2.588))]
    m, rear = 'shell', V((0, .14, 2.588))
    for i, key in enumerate(('brow', 'brow corner', 'rail')):
        p.facet(key, [a[i], a[i+1], b[i+1], b[i]], 'graphite' if i < 2 else m, 'brow' if i < 2 else 'rail')
        p.facet('slope '+key, [b[i], b[i+1], t[i+1], t[i]], m, 'cap front' if i < 2 else 'rail')
    p.facet('top', t+[rear], m, 'top')
    p.facet('back', [rear, t[3], b[3], V((0, .21, 2.505))], m, 'back')
    p.cut('top', (0, -1.12, 0), (0, 1, 0))
    p.cut('top', (0, -.34, 0), (0, 1, 0))
    p.cut_line('rail', 'x', (-.62, 2.4), (-.55, 2.5))
    p.cut_line('slope rail', 'x', (-.55, 2.5), (-.50, 2.6))
    p.hatch('top', 'z', oct_(0, -.73, .84, .60, .10), 'shell')
    lamps = p.pocket('brow', 'y', [(-.47, 2.442), (.47, 2.442), (.47, 2.492), (-.47, 2.492)], .045, 'graphite', 'seal')
    side_lamp = p.pocket('brow corner', 'y', [(.776, 2.442), (.914, 2.442), (.914, 2.492), (.776, 2.492)], .04, 'graphite', 'seal')
    p.finish()
    # under the overhang
    under = [V((s*q.x, q.y, 2.425)) for s in (1,) for q in a]+[V((A1.x-.1, .21, 2.425)), V((A1.x-.1, A1.y+.05, 2.425)),
             V((W1.x-.05, W1.y+.06, 2.425)), V((0, C1.y+.06, 2.425))]
    for s in SIDES:
        q = [V((s*v.x, v.y, v.z)) for v in under]
        mesh('Roof | soffit', q, [(0, 1, 6, 7), (1, 2, 5, 6), (2, 3, 4, 5)], 'graphite')
    return lamps, side_lamp


# ---- aft of the doors -----------------------------------------------------
def hull():
    p = Plating('Hull', (0, 1.2, 1.6), mesh)
    top = V((A1.x+.03, .22, 2.42))
    p.facet('flank', [WALL(-.02, BELT), I0, H0, G0, F0, E2, V((A1.x, -.07, 2.42))], 'shell', 'flank')
    p.facet('buttress', [E2, F0, F1, E3], 'shell', 'slope')
    p.facet('slope', [V((0, .22, 2.50)), E3, F1, V((0, .72, 2.085))], 'graphite', 'slope')
    p.facet('shoulder', [F0, G0, G1, F1], 'shell', 'shoulder')
    p.facet('deck', [V((0, .72, 2.085)), F1, G1, V((0, 2.73, 2.085))], 'graphite', 'deck')
    p.facet('tail slope', [V((0, 2.73, 2.085)), G1, H1, V((0, 3.035, 1.70))], 'shell', 'tail')
    p.facet('tail corner', [G0, H0, H1, G1], 'shell', 'tail')
    p.facet('tail', [V((0, 3.035, 1.70)), H1, V((1.10, 3.035, 1.20)), V((0, 3.035, 1.20))], 'graphite', 'gate')
    p.cut('tail', (.66, 0, 0), (1, 0, 0))
    p.facet('tail side', [H0, I0, V((1.16, 3.02, 1.20)), V((1.10, 3.035, 1.20)), H1], 'graphite', 'gate')
    # joints
    p.cut_line('flank', 'x', (.36, 1.4), (.30, 2.6))
    p.cut_line('flank', 'x', (1.42, 1.4), (1.36, 2.1))
    p.cut_line('flank', 'x', (2.44, 1.4), (2.36, 2.1))
    p.cut_line('shoulder', 'z', (0, 1.38), (2, 1.38))
    p.cut_line('tail slope', 'z', (.52, 0), (.52, 4))
    # one band of colour, run up the quarter behind the wheels' joint
    p.hatch('flank', 'x', [(2.4217, 1.56), (2.5417, 1.56), (2.491, 2.0), (2.371, 2.0)], 'ochre')
    p.hatch('shoulder', 'z', [(.94, 2.366), (1.08, 2.371), (1.08, 2.491), (.94, 2.486)], 'ochre')
    out = {'bustle': p.pocket('tail slope', 'z', [(-.40, 2.79), (.40, 2.79), (.40, 2.975), (-.40, 2.975)], .022, 'shell', 'shell', up=(0, -1, 0))}
    out['vent'] = p.pocket('flank', 'x', [(.02, 1.80), (.235, 1.80), (.20, 2.30), (.02, 2.30)], .055, 'graphite', 'seal')
    p.hatch('flank', 'x', oct_(.90, 1.80, .62, .24, .035), 'shell')
    out['port'] = p.pocket('flank', 'x', oct_(1.90, 1.80, .52, .20, .03), .05, 'graphite', 'graphite')
    out['bed'] = p.pocket('deck', 'z', [(-.80, 1.12), (.80, 1.12), (.80, 2.60), (-.80, 2.60)], .20, 'graphite', 'graphite', up=(0, 1, 0))
    out['core'] = p.pocket('slope', 'z', [(-.60, .275), (.60, .275), (.60, .66), (-.60, .66)], .07, 'graphite', 'seal', up=(0, -1, 0))
    out['gate'] = p.pocket('tail', 'y', oct_(0, 1.455, 1.02, .40, .05), .06, 'graphite', 'graphite')
    p.finish()
    return out


# ---- wheel housings -------------------------------------------------------
def housing(name, sideline, arch, front):
    """sideline: (y, z) of the top edge from the nose end to the tail end."""
    p = Plating(name, (1.2, (sideline[0][0]+sideline[-1][0])/2, 1.2), mesh)
    X0, X1 = 1.675, 1.595
    P = sideline
    drop = lambda i: .058 if 0 < i < len(P)-1 else 0
    outer = [V((X0, y, z-drop(i))) for i, (y, z) in enumerate(P)]
    ridge = [V((X1, y, z)) for y, z in P]
    face = outer+[V((X0, y, z)) for y, z in reversed(arch)]
    p.facet('face', face, 'shell', 'face')
    k = len(P)
    inner = front
    for i in range(k-1):
        a, b = inner[i], inner[i+1]
        key = ('fore', 'fore slope', 'top', 'aft slope', 'aft')[i]
        p.facet(key, [a, ridge[i], ridge[i+1], b], 'graphite' if i in (0, 4) else 'shell', 'end %d' % i if i in (0, 4) else 'lid')
        if i in (0, k-2):
            p.facet(key+' edge', [ridge[i], outer[i], outer[i+1], ridge[i+1]], 'graphite', 'end %d' % i)
        else:
            p.facet(key+' edge', [ridge[i], outer[i], outer[i+1], ridge[i+1]], 'shell', 'face')
    return p


def liner(arch, x0, x1, foot):
    """Inside of a wheel housing: follows the arch, dark, with a rolled lip."""
    up = [(y, z+.006) for y, z in arch]
    for s in SIDES:
        pts = [V((s*x, y, z)) for x in (x1, x0) for y, z in up]
        k = len(up)
        mesh('Housing | liner', pts, [(i, i+1, k+i+1, k+i) for i in range(k-1)], 'graphite')
        back = [V((s*x0, y, z)) for y, z in up]+[V((s*x0, y, z)) for y, z in foot]
        mesh('Housing | inner wall', back, [tuple(range(len(back)))], 'graphite')
        # pressed stiffeners up the wall and over the arch
        y0, y1 = up[0][0], up[-1][0]
        top = lambda y: next((za+(zb-za)*(y-ya)/(yb-ya) for (ya, za), (yb, zb) in zip(up, up[1:]) if ya <= y <= yb), up[0][1])
        n = max(3, round((y1-y0)/.32))
        for i in range(n):
            y = y0+(y1-y0)*(i+.5)/n
            z = top(y)
            box('Housing | wall rib', (s*(x0+.010), y, (.93+z)/2), (.022, .055, z-.95), 'graphite', .008)
            box('Housing | arch rib', (s*(x0+x1)/2, y, z-.012), (x1-x0-.05, .055, .022), 'graphite', .008)
    wire_lip(arch)


def wire_lip(arch):
    """A pressed return round the arch, not a tube."""
    pts = [V((0, y, z)) for y, z in arch]
    out, low = [], []
    for i, p in enumerate(pts):
        a, b = pts[max(0, i-1)], pts[min(len(pts)-1, i+1)]
        t = (b-a).normalized()
        n = V((0, t.z, -t.y))
        if n.z > 0:
            n = -n
        low.append(n)
    for s in SIDES:
        rows = []
        for dx, d in ((-.030, -.012), (.006, -.012), (.010, -.008), (.010, .012), (.006, .016), (-.030, .016)):
            rows.append([V((s*(1.675+dx), p.y, p.z))+n*d for p, n in zip(pts, low)])
        o = loft('Housing | arch lip', [[r[i] for r in rows] for i in range(len(pts))], 'rubber', .0)
        shade(o, .3)


FRONT_LINE = [(-3.00, 1.14), (-2.965, 1.42), (-2.73, 1.565), (-1.80, 1.575), (-1.585, 1.49), (-1.515, 1.08)]
FRONT_ARCH = [(-2.925, 1.14), (-2.80, 1.345), (-2.57, 1.462), (-1.93, 1.462), (-1.70, 1.345), (-1.575, 1.08)]
REAR_LINE = [(.035, 1.08), (.085, 1.42), (.29, 1.565), (2.76, 1.60), (2.985, 1.48), (3.045, 1.14)]
REAR_ARCH = [(.16, 1.08), (.285, 1.345), (.515, 1.462), (2.585, 1.462), (2.815, 1.345), (2.945, 1.14)]


def housings():
    out = {}
    x = .82
    inner = [V((x, -3.00, 1.14)), V((x, -2.965, 1.42)), V((x, -2.73, 1.565)), V((1.205, -1.80, 1.575)),
             V((1.21, -1.585, 1.49)), V((1.16, -1.515, 1.08))]
    p = housing('Front housing', FRONT_LINE, FRONT_ARCH, inner)
    # the top follows the foot of the glass
    for f in p._of('top'):
        bmesh.ops.delete(p.bm, geom=[f], context='FACES_ONLY')
    p.facet('top', [V((x, -2.73, 1.565)), V((1.595, -2.73, 1.565)), V((1.595, -1.80, 1.575)), V((1.205, -1.80, 1.575)),
                    V((1.17, -2.03, 1.572)), V((.885, -2.662, 1.567)), V((x, -2.662, 1.567))], 'shell', 'lid')
    p.cut('face', (0, -2.25, 0), (0, 1, 0), lambda c: c.z > 1.3)
    out['lamp'] = p.pocket('fore', 'y', [(.93, 1.205), (1.545, 1.205), (1.575, 1.235), (1.575, 1.355), (1.54, 1.385), (.96, 1.385), (.90, 1.33), (.90, 1.235)], .085, 'graphite', 'seal')
    p.hatch('top', 'z', oct_(1.40, -2.20, .24, .62, .03), 'graphite')
    p.finish()
    liner(FRONT_ARCH, .84, 1.67, [(-1.575, .88), (-2.42, .88), (-2.90, 1.10)])

    inner = [V((1.17, .035, 1.08)), V((1.215, .085, 1.42))]+[V((wall(z)-.01, y, z)) for y, z in ((.29, 1.565), (2.76, 1.60))]
    inner += [V((1.17, 2.985, 1.48)), V((1.14, 3.045, 1.14))]
    p = housing('Rear housing', REAR_LINE, REAR_ARCH, inner)
    for y in (.98, 2.12):
        p.cut('face', (0, y, 0), (0, 1, -.12), lambda c: c.z > 1.3)
    for y0, y1 in ((.40, 1.40), (1.52, 2.66)):
        p.hatch('top', 'z', oct_(1.405, (y0+y1)/2, .30, y1-y0, .035), 'shell')
    out['tail'] = p.pocket('aft', 'y', oct_(1.41, 1.335, .33, .20, .03), .07, 'graphite', 'seal')
    p.finish()
    liner(REAR_ARCH, .84, 1.67, [(2.90, 1.12), (2.55, .88), (.16, .88)])
    # between the rear wheels: the drive's junction box, its lines, and the bracket they hang from
    for s in SIDES:
        box('Junction | bracket', (s*.862, 1.55, 1.215), (.030, .44, .30), 'dark steel', .006)
        box('Junction | box', (s*.930, 1.55, 1.235), (.110, .33, .20), 'graphite', .012)
        box('Junction | lid', (s*.989, 1.55, 1.235), (.010, .29, .160), 'dark steel', .004)
        for a in (-.12, .12):
            for b in (-.058, .058):
                screw((s*.995, 1.55+a, 1.235+b), s*X, .008)
        box('Junction | plate', (s*.9955, 1.55, 1.245), (.002, .13, .050), 'ochre', .0005)
        for a in (-.10, 0, .10):
            t = -1 if a < 0 else 1
            turn('Junction | gland', (s*.930, 1.55+a, 1.335), Z, [(0, .024), (.012, .024), (.014, .018), (.040, .018), (.042, .012)], 'steel', 18)
            roundline('Junction | line', [(s*.930, 1.55+a, 1.360), (s*.930, 1.55+a, 1.415), (s*.900, 1.55+a+t*.30, 1.425), (s*.880, 1.55+a+t*.62, 1.405)], .011, 'rubber', .05)
    return out


# ---- nose, keel and sills -------------------------------------------------
def nose():
    """Flat across the middle, swept back at the corners."""
    p = Plating('Nose', (0, -2.5, 1.2), mesh)
    row = lambda xs, y, z: [V((xs[0], y, z)), V((xs[1], y, z)), V((xs[2], y+.075, z))]
    top = [C0, V((.44, -2.66, BELT)), HOOD]
    brim, lip = row((0, .43, .665), -3.04, 1.355), row((0, .425, .66), -3.105, 1.24)
    foot, sole = row((0, .40, .61), -3.085, .97), [V((0, -2.50, .645)), V((.36, -2.50, .645)), V((.46, -2.50, .665))]
    for i, side_ in enumerate(('', ' corner')):
        p.facet('hood'+side_, [top[i], top[i+1], brim[i+1], brim[i]], 'shell', 'hood')
        p.facet('face'+side_, [brim[i], brim[i+1], lip[i+1], lip[i]], 'shell', 'hood')
        p.facet('chin'+side_, [lip[i], lip[i+1], foot[i+1], foot[i]], 'graphite', 'chin'+side_)
        p.facet('skid'+side_, [foot[i], foot[i+1], sole[i+1], sole[i]], 'dark steel', 'skid')
    p.facet('cheek', [HOOD, brim[2], lip[2], foot[2], sole[2], V((.70, -2.42, 1.0))], 'graphite', 'cheek', screws=False)
    p.hatch('hood', 'z', oct_(0, -2.85, .70, .24, .035), 'shell')
    out = p.pocket('chin', 'y', oct_(0, 1.105, .62, .17, .03), .10, 'graphite', 'seal')
    p.finish()
    for s in SIDES:                                  # closes the slot beside the wheel housing
        plate = [V((s*x, y, z)) for x, y, z in ((.60, -2.70, .98), (.845, -2.70, 1.03), (.845, -2.62, 1.555), (.67, -2.66, 1.545))]
        poly('Nose | bulkhead', plate, 'graphite', .004, (0, .02, 0))
    # a bar from the nose out under the lamps: it takes the brush, and ties the wheel housings to the frame
    for s in SIDES:
        S = lambda *q: V((s*q[0], q[1], q[2]))
        roundline('Nose | brush bar', [S(.58, -3.02, 1.050), S(.72, -3.062, 1.050), S(1.50, -3.040, 1.075), S(1.612, -2.965, 1.080), S(1.612, -2.900, 1.170)], .027, 'graphite', .07)
        turn('Nose | bar socket', S(.625, -3.034, 1.050), S(.72, -3.062, 1.050)-S(.58, -3.02, 1.050), [(-.030, .028), (-.030, .044), (.022, .044), (.030, .036), (.030, .028)], 'dark steel', 24)
        for x in (.905, 1.20, 1.49):
            beam('Nose | bar stay', S(x, -3.047, 1.060+.03*(x-.72)), S(x, -2.990, 1.152), .050, .012, 'graphite', .003)
            disc('Nose | bar bolt', S(x, -3.012, 1.132), Y, .010, .014, 'steel', 0, 6)
    # cooling slots and skid runners on the plate that meets the rocks
    for x in (-.24, 0, .24):
        a, b = V((x, -2.98, .912)), V((x, -2.56, .678))
        n = (b-a).cross(X).normalized()
        n = n if n.z < 0 else -n
        beam('Nose | runner', a+n*.004, b+n*.004, .055, .016, 'dark steel', .005)
    return out


def keel():
    p = Plating('Keel', (0, .6, .9), mesh, bed='seal')
    z, w = .645, .46
    p.facet('belly', [V((0, -2.50, z)), V((w, -2.50, z)), V((w, 2.45, z)), V((0, 2.45, z))], 'graphite', 'belly')
    p.facet('bilge', [V((w, -2.50, z)), V((w, 2.45, z)), V((.84, 2.55, .90)), V((.84, -2.42, .90))], 'graphite', 'bilge')
    p.facet('ramp', [V((0, 2.45, z)), V((w, 2.45, z)), V((.84, 2.55, .90)), V((.90, 3.00, 1.19)), V((0, 3.00, 1.19))], 'graphite', 'ramp')
    for y in (-1.5, -.2, 1.2):
        p.cut('belly', (0, y, 0), (0, 1, 0))
        p.cut('bilge', (0, y, 0), (0, 1, 0))
    p.finish(pitch=.24)
    # the floor pan under the doors, and the sills the doors shut on
    for s in SIDES:
        # posts between the doors and the housings
        poly('Post | rear', [V((s*x, .10, z)) for x, z in ((.90, .93), (1.158, .93), (1.205, 1.56), (.90, 1.56))], 'graphite', .004, (0, -.125, 0))
        # what shuts the hollow behind the cab: up the jamb the door closes on, and over the housing's shoulder
        e = .012
        poly('Post | jamb', [V((s*(wall(BELT)-e), -.014, BELT)), V((s*(A1.x-e), -.064, 2.42)), V((s*(A1.x-.17), -.064, 2.42)), V((s*(wall(BELT)-.17), -.014, BELT))], 'graphite', .003, (0, .012, 0))
        poly('Post | closeout', [V((s*.852, y, z)) for y, z in ((.085, .95), (.30, .95), (.30, 1.20), (.80, 1.46), (.80, 1.64), (.085, 1.64))], 'graphite', .003, (-s*.010, 0, 0))
        loft('Post | front', [[(s*x, y+d, z) for x, d in ((.90, 0), (xo, 0), (xo, .10), (.90, .10))] for z, xo, y in ((.93, 1.158, -1.578), (1.56, 1.205, -1.668))], 'graphite', .004)
        loft('Floor pan', [[(s*x, y, h) for x, h in ((.46, .70), (1.10, .86), (1.165, .93), (1.165, .985), (.60, .985))]
                           for y in (-1.56, .10)], 'graphite', .006)


def rocker():
    """Sill step: a boxed rail between the housings that takes the rocks."""
    p = Plating('Rocker', (1.35, -.74, .80), mesh)
    y0, y1 = -1.50, .02
    a = [(1.06, .90), (1.50, .905), (1.585, .862), (1.585, .765), (1.46, .70), (1.06, .70)]
    for i, key in enumerate(('tread', 'nosing', 'rub', 'under', 'sole')):
        (x, z), (u, w) = a[i], a[i+1]
        t = lambda x: .16*max(0, x-1.30)/.285
        p.facet(key, [V((x, y0+t(x), z)), V((u, y0+t(u), w)), V((u, y1-t(u), w)), V((x, y1-t(x), z))],
                'deck' if key == 'tread' else 'graphite', 'rail' if key != 'tread' else 'tread', screws=key == 'rub')
    p.finish(pitch=.3)
    for s in SIDES:
        for y in (y0+.02, y1-.02):
            t = 1 if y < -1 else -1
            loft('Rocker | end', [[(s*x, y+t*(.02+.16*max(0, x-1.30)/.285)+d, z) for x, z in a] for d in (0, t*.01)], 'graphite', .003)
        for y in (-1.16, -.74, -.32):
            loft('Rocker | outrigger', [[(s*x, y+d, z) for d, z in ((-.045, .735), (.045, .735), (.035, .88), (-.035, .88))]
                                       for x in (.72, 1.12)], 'graphite', .006)


def build():
    out = {}
    with section('body'):
        cab()
        out['roof'] = roof()
        out.update(hull())
        out.update(housings())
        out['nose'] = nose()
        keel()
        rocker()
    return out
