"""HALCYON upper hull. Beam, distance aft and height, in design metres.

The loft in isobath.py is only the inner hull here. The outer skin is shaped
over it from one cross section: a spine that carries the canopy line aft, a
carapace that overhangs the cabin flanks, a drive housing on each side and a
glove that covers the wing roots. Between carapace and housing the skin is
open: that trench holds the plumbing. The shape is then cut into large panels
by the same joints as the underside.
"""
from functools import lru_cache
from math import cos, hypot, pi, radians, sin

from mathutils import Vector

from . import isobath as h
from .panelling import Shelter, Skin, inside
from .ventral import SWEEP, hatch, knots, run
from .isobath import (P, Qs, blend, box, line, mesh, rod, skin, stencil,
                      ablator, carbon, graph, gunmetal, ti, bronze, main, tile,
                      seal, ochre, ink, thermal, warm)

STANDOFF = .05
BOW = -19.02

# ---------------------------------------------------------------------------
# Cross section. Knots from the centreline out: spine, its edge, its foot,
# edge of the deck, lip of the carapace, inner lip of the drive housing, the
# two edges of its top, its foot, rim over the wing.
SPINE, CREST, FOOT, EDGE, LIP, COAMING, RIDGE, CROWN, GLOVE, RIM = range(10)
CROWNED = .42
ROLL = (.0, .10, .10, .085, .07, .07, .085, .10, .10, .05)      # radius of each fold

_beam = {
    CREST: knots([(-6.4,1.30),(-3.0,1.34),(1.0,1.20),(6.0,1.06),(12.0,1.00),(18.7,.92)], .6),
    FOOT: knots([(-6.4,1.72),(-3.0,2.02),(1.0,1.92),(6.0,1.76),(12.0,1.66),(18.7,1.46)], .6),
    EDGE: knots([(-5.2,2.86),(-2.8,3.70),(.4,4.02),(5.2,4.20),(10.0,4.06),(15.5,3.80),(18.7,3.62)], .5),
    LIP: knots([(-5.2,3.35),(-2.8,3.98),(.4,4.34),(5.2,4.55),(10.0,4.40),(15.5,4.12),(18.7,3.93)], .5),
    COAMING: knots([(-5.2,4.40),(-1.2,5.16),(2.0,5.44),(5.2,5.64),(10.0,5.62),(14.0,5.50),(18.7,5.40)], .5),
    RIDGE: knots([(-5.2,5.05),(-1.2,5.72),(2.0,5.92),(5.2,6.06),(10.0,6.02),(14.0,5.90),(18.7,5.78)], .5),
    CROWN: knots([(-5.2,5.95),(-1.2,7.05),(2.0,7.62),(5.2,7.78),(8.5,7.64),(12.2,7.46),(15.5,7.30),(18.7,7.12)], .5),
    GLOVE: knots([(-5.2,6.78),(-1.2,8.05),(2.0,8.70),(5.2,8.88),(8.5,8.48),(12.2,8.26),(15.5,8.06),(18.7,7.94)], .5),
}
_height = {
    SPINE: knots([(-6.4,4.23),(-2.0,4.20),(4.0,4.14),(9.0,3.99),(13.0,3.72),(16.2,3.30),(18.7,2.74)], .8),
    CREST: knots([(-6.4,4.16),(-2.0,4.13),(4.0,4.07),(9.0,3.92),(13.0,3.66),(16.2,3.26),(18.7,2.71)], .8),
    FOOT: knots([(-6.4,3.98),(-4.2,3.80),(1.8,3.76),(5.0,3.68),(8.5,3.61),(12.2,3.45),(15.5,3.37),(16.5,3.22),(18.7,2.64)], .4),
    EDGE: knots([(-5.2,3.62),(-2.8,3.54),(1.8,3.50),(5.0,3.41),(8.5,3.33),(12.2,3.18),(15.5,3.09),(16.5,2.95),(18.7,2.40)], .4),
    LIP: knots([(-5.2,2.70),(-2.8,3.02),(.4,3.09),(5.0,2.98),(8.5,2.91),(12.2,2.78),(15.5,2.75),(16.5,2.72),(17.5,2.67),(18.7,2.36)], .4),
    COAMING: knots([(-5.2,.66),(-1.2,1.28),(2.0,1.92),(5.0,2.36),(8.5,2.74),(12.2,3.09),(15.5,3.32),(17.0,3.24),(18.7,2.98)], .5),
    RIDGE: knots([(-5.2,1.00),(-1.2,1.72),(2.0,2.24),(5.0,2.66),(8.5,3.03),(12.2,3.39),(15.5,3.62),(17.0,3.60),(18.7,3.34)], .5),
    CROWN: knots([(-5.2,1.08),(-1.2,1.76),(2.0,2.28),(5.0,2.70),(8.5,3.08),(12.2,3.46),(15.5,3.70),(17.0,3.70),(18.7,3.41)], .5),
    GLOVE: knots([(-5.2,.70),(-1.2,1.08),(2.0,1.32),(5.0,1.49),(8.5,1.76),(12.2,2.08),(15.5,2.31),(17.0,2.34),(18.7,2.10)], .5),
    RIM: knots([(-7.6,.34),(-4.2,.42),(-2.2,.78),(-.4,.98),(9.0,1.01),(12.4,.98),(14.6,.86),(15.6,.90),(16.8,1.06),(18.7,1.02)], .4),
}


@lru_cache(maxsize=None)
def chine(y):
    """Half breadth of the inner hull at its upper chine."""
    station = y
    for _ in range(6):
        station = min(16.5, station+y-P(1, station, 7).y)
    return P(1, station, 7).x


def _loft(y):
    """The inner hull's own section, pushed out by the standoff."""
    r = h.ring(y)
    pts = [r[0], r[1], r[1].lerp(r[2], .60), r[2], r[3], r[4], r[4].lerp(r[5], .93), r[5].lerp(r[6], .22), r[6], r[7]]
    pts = [Vector((p.x, p.z)) for p in pts]
    d = blend(.015, STANDOFF, max(0, min(1, (y-BOW)/1.2)))
    out = []
    for i, p in enumerate(pts):
        a, b = pts[max(0, i-1)], pts[min(len(pts)-1, i+1)]
        t = (b-a).normalized()
        out.append((max(0, p.x-t.y*d) if i else 0, p.y+t.x*d))
    return out


@lru_cache(maxsize=None)
def _row(i):
    """[(beam, height)] of the ten knots, every two centimetres."""
    y = BOW-.2+i*.02
    fore = _loft(min(y, 8)) if y < -.4 else None
    out = []
    for k in range(10):
        # The spine grows straight out of the canopy; the flanks follow later.
        w = h._ease((y+(7.0 if k <= CREST else 6.4))/(.9 if k <= CREST else 1.8 if k == FOOT else 1))
        if k > FOOT:
            w = h._ease((y+5.5)/4.9)
        x = 0 if k == SPINE else chine(y)-.06 if k == RIM else None
        if w <= 0:
            out.append(fore[k])
            continue
        p = (_beam[k](y) if x is None else x, _height[k](y))
        out.append(p if w >= 1 else (blend(fore[k][0], p[0], w), blend(fore[k][1], p[1], w)))
    return tuple(out)


@lru_cache(maxsize=None)
def section(y):
    t = (y-BOW+.2)/.02
    i = int(t)
    t -= i
    return tuple((a+(c-a)*t, b+(d-b)*t) for (a, b), (c, d) in zip(_row(i), _row(i+1)))


@lru_cache(maxsize=None)
def girth(y):
    """Metres of skin from the centreline out to each knot."""
    pts, out = section(y), [0.0]
    for a, b in zip(pts, pts[1:]):
        out.append(out[-1]+hypot(b[0]-a[0], b[1]-a[1]))
    return tuple(out)


@lru_cache(maxsize=1 << 20)
def surface(g, y):
    """Outer mould line, laid out flat: girth from the centreline, and aft."""
    side, a = (1 if g >= 0 else -1), abs(g)
    pts, cum = section(y), girth(y)
    k = next((i for i in range(1, 9) if a < cum[i]), 9)-1
    a0, a1 = cum[k], cum[k+1]
    def at(k, a):
        t = (a-cum[k])/max(1e-6, cum[k+1]-cum[k])
        return blend(pts[k][0], pts[k+1][0], t), blend(pts[k][1], pts[k+1][1], t)
    p = at(k, a)
    if a < (r := min(CROWNED, .45*cum[1])):                # no ridge down the middle
        p = (p[0], p[1]-(pts[0][1]-pts[1][1])/max(1e-6, cum[1])*(r-a)**2/(2*r))
    j = k if a-a0 < a1-a else k+1
    if 0 < j < 9:                                          # rolled fold
        r = roll(j, y)
        t = (a-cum[j]+r)/(2*r)
        if 0 < t < 1:
            u, v, w = at(j-1, cum[j]-r), pts[j], at(j, cum[j]+r)
            p = [u[i]*(1-t)**2+v[i]*2*t*(1-t)+w[i]*t*t for i in (0, 1)]
    return Vector((side*p[0], y, p[1]))


def flat(x, y):
    """Layout position of the skin above a point in plan."""
    pts, cum = section(y), girth(y)
    a = abs(x)
    k = next((i for i in range(1, 9) if a < pts[i][0]), 9)-1
    t = (a-pts[k][0])/max(1e-6, pts[k+1][0]-pts[k][0])
    return (1 if x >= 0 else -1)*blend(cum[k], cum[k+1], t), y


def at(k, off=0.0):
    """Curve that runs `off` metres outboard of a knot; k may lie between two."""
    i, f = int(k), k-int(k)
    return lambda y: (girth(y)[i] if not f else blend(girth(y)[i], girth(y)[i+1], f))+off


def roll(k, y):
    """Radius of a fold: it closes up with its neighbours towards the bow."""
    cum = girth(y)
    return min(ROLL[k], .45*(cum[k]-cum[k-1]), .45*(cum[k+1]-cum[k]))


def fold(k, side):
    """Tangent line of a fold, inboard (-1), on it (0) or outboard (1)."""
    return lambda y: girth(y)[k]+side*roll(k, y)


def edge_band(y):
    """Width of the strip along the rim. It stays outboard of the glove fold."""
    cum = girth(y)
    return min(.52, .42*(cum[RIM]-cum[GLOVE]))


def normal(g, y):
    e = .012
    return (surface(g+e, y)-surface(g-e, y)).cross(surface(g, y+e)-surface(g, y-e)).normalized()


def on_skin(g, y, lift=0.0):
    return surface(g, y)+normal(g, y)*lift


@lru_cache(maxsize=None)
def _inner_rows(y):
    station, out = y, []
    for u in range(8):
        s = min(y, 16.5)
        for _ in range(6):
            s = min(16.5, s+y-P(1, s, u).y)
        v = P(1, s, u)
        if y > 16.5:                                       # folded stern deck
            a, b = P(1, 16.5, u), h.cap_crease(1, u)
            v = a.lerp(b, max(0, min(1, (y-a.y)/(b.y-a.y))))
        out.append((v.x, v.z))
    return out


def inner(x, y):
    """Height of the inner hull: the floor of the trench."""
    x, pts = abs(x), _inner_rows(y)
    for (a, u), (b, v) in zip(pts, pts[1:]):
        if x <= b:
            return blend(u, v, (x-a)/max(1e-6, b-a))
    return pts[-1][1]


# ---------------------------------------------------------------------------
# Openings.
def canopy_opening():
    """The skin stops just short of the capping strips round the glazing."""
    e = .085
    half = [(h.CANOPY_TOE-e, u*h.chin_u(h.CANOPY_TOE)/24) for u in range(25)]
    rows = lambda a, b, n: [blend(a, b, i/n) for i in range(n+1)]
    down = lambda eta, u: h._shift(eta, u, 'long', e)[1]
    half += [(eta, down(eta, h.chin_u(eta))) for eta in rows(h.CANOPY_TOE-e, h.CANOPY_POST+e, 20)]
    half += [(eta, down(eta, h.sill_u(eta))) for eta in rows(h.CANOPY_POST+e, h.CANOPY_AFT+e, 16)]
    half += [(h.CANOPY_AFT+e, u) for u in rows(h.sill_u(h.CANOPY_AFT), 1.93, 8)]
    half += [(eta, 1.93) for eta in rows(h.CANOPY_AFT+e, h.CANOPY_HOOP+e+.02, 5)[1:]]
    half += [(h.CANOPY_HOOP+e+.02, u) for u in rows(1.93, 0, 14)[1:]]
    out = []
    for eta, u in half:
        p = Qs(eta, u)
        q = flat(p.x, p.y)
        if not out or hypot(q[0]-out[-1][0], q[1]-out[-1][1]) > .03:
            out.append(q)
    out[0] = (0, out[0][1])
    out[-1] = (0, out[-1][1])
    return out+[(-g, y) for g, y in reversed(out[1:-1])]


TRENCH = (.35, 15.15, -1.05, 15.85)         # ends at the carapace, ends at the housing


def trench_opening(s):
    a, b, c, d = TRENCH
    path = run(at(LIP), a, b, .5)+[(g, y) for g, y in reversed(run(at(COAMING), c, d, .5))]
    return [(s*g, y) for g, y in path]


SHUTTERS = [7.05+.66*i for i in range(8)]


def shutter_opening(s):
    a, b = SHUTTERS[0]-.10, SHUTTERS[-1]+.70
    return [(s*g, y) for g, y in run(at(RIDGE, .20), a, b, .5)+run(at(RIDGE, 1.08), a, b, .5)[::-1]]


RADIATORS = (6.75, 10.95)


def radiator_opening(s):
    a, b = RADIATORS
    inner_edge, outer_edge = run(at(FOOT, .26), a, b, .5), run(at(EDGE, -.62), a+.50, b+.50, .5)
    return [(s*g, y) for g, y in inner_edge+outer_edge[::-1]]


def lamp_opening(s):
    g, y = flat(*P(1, -14.5, 4.52).xy)
    return [(s*(g+a), y+b) for a, b in [(-.075,-.20),(0,-.26),(.075,-.20),(.075,.20),(0,.26),(-.075,.20)]]


def openings():
    out = [canopy_opening()]
    for s in (-1, 1):
        out += [trench_opening(s), shutter_opening(s), radiator_opening(s), lamp_opening(s)]
    return out


# ---------------------------------------------------------------------------
# Joints.
# Covers by (knot, offset, aft, width, length); port and starboard differ.
HATCHES = [(1, CROWN,.98,3.1,.62,1.05), (-1, CROWN,.98,3.1,.62,1.05), (1, CROWN,.92,12.4,.56,.80),
           (-1, CROWN,.92,13.2,.56,1.35), (1, EDGE,-1.18,4.55,.62,.62), (-1, EDGE,-1.10,3.95,.80,.52),
           (1, GLOVE,.29,-.35,.36,.72), (-1, GLOVE,.29,-.35,.36,.72), (1, RIDGE,.78,1.9,.50,.84),
           (-1, RIDGE,.78,1.9,.50,.84), (1, COAMING,.62,-6.1,.42,.70), (-1, COAMING,.62,-6.1,.42,.70)]
ESCAPE = (0, .15, .98, 1.12)                # dorsal hatch on the spine


def escape_ring(grow=0.0):
    x, y, w, l = ESCAPE
    a, b, c = w/2+grow, l/2+grow, .20+grow*.4
    return [(x+u, y+v) for u, v in [(-a,-b+c),(-a+c,-b),(a-c,-b),(a,-b+c),(a,b-c),(a-c,b),(-a+c,b),(-a,b-c)]]


def covers():
    out = []
    for s, k, off, y, w, l in HATCHES:
        out.append([(s*(at(k, off)(y)+u), v) for u, v in hatch(0, y, w, l, .13, .30)])
    return out


def layout():
    seams, creases = [], []

    def both(path, into, closed=False):
        for s in (-1, 1):
            pts = [(s*g, y) for g, y in path]
            into.append((pts, closed) if into is seams else pts)

    def cut(y, a, b, k=SWEEP):
        """Joint from curve a, where it passes y, across to curve b."""
        g0, g1 = a(y), b(y)
        for _ in range(8):
            g1 = b(y+(g1-g0)*k)
        both([(g0, y), (g1, y+(g1-g0)*k)], seams)

    # Folds.
    spans = {CREST: (-5.95, 18.2), FOOT: (-5.9, 18.2), EDGE: (-4.8, 18.1), LIP: (-4.7, 17.9),
             COAMING: (-14.5, 17.3), RIDGE: (-14.5, 17.4), CROWN: (-14.5, 18.0), GLOVE: (-14.5, 17.8)}
    trench = {LIP: TRENCH[:2], COAMING: TRENCH[2:]}
    for k, (a, b) in spans.items():
        for off in (-1, 0, 1):
            if k in trench:
                u, v = trench[k]
                for y0, y1 in ((a, u-.25), (v+.25, b)):
                    both(run(fold(k, off), y0, y1), creases)
            else:
                both(run(fold(k, off), a, b), creases)
    for y0, y1 in ((BOW+.2, h.CANOPY_TOE-.3), (h.CANOPY_HOOP+.35, 18.5)):
        creases.append(run(lambda y: 0.0, y0, y1))
        both(run(lambda y: min(CROWNED, .45*girth(y)[1]), y0, y1), creases)
    for k, y1 in ((LIP, -8.6),):
        for off in (-1, 0, 1):
            both(run(fold(k, off), -14.5, y1), creases)
    # The bow draws in fast: carry every fold to the tip in short steps.
    for k in range(CREST, RIM):
        for off in (-1, 0, 1):
            both(run(fold(k, off), BOW-.02, -14.5, .14), creases)
    # Long joints: in the valleys and set back from the edges, never on them.
    rim = [(g, y) for g, y in canopy_opening() if g > 0]
    def glazing(y):
        """Lower edge of the glazing."""
        return max(blend(a, b, (y-u)/(v-u)) for (a, u), (b, v) in zip(rim, rim[1:]) if u <= y <= v and u < v)
    valley = at(COAMING, -.02)
    both(run(valley, BOW-.1, TRENCH[2]), seams)
    both(run(at(FOOT, .02), -5.96, 18.9), seams)
    strip = lambda y: at(EDGE)(y)-blend(.10, .44, h._ease((y+4.9)/2.2))
    both(run(strip, -4.90, 18.9), seams)
    sill = max((p for p in rim if p[1] > h.CANOPY_AFT-.4), key=lambda p: p[0]+p[1])      # lower aft corner of the glazing
    both([(sill[0]-.03, sill[1]-.03)]+run(at(LIP, .02), h.CANOPY_AFT+.45, TRENCH[0]), seams)
    face, foot, band = at(CROWN, .34), at(GLOVE, .02), lambda y: at(RIM)(y)-edge_band(y)
    def shoulder(y):
        """The joint ahead of the drive housing."""
        return -5.55+(y-valley(-5.55))*.24
    for curve in (face, foot):
        y = -4
        for _ in range(12):
            y = shoulder(curve(y))
        both(run(curve, y, 18.9), seams)
    both([(at(RIM)(-14.0), -14.0)]+run(band, -13.8, 17.8), seams)
    # Rows of joints. Neighbouring strakes are staggered.
    for y, k in [(-3.4,.30),(1.45,.30),(6.15,.30),(11.6,.30),(15.2,.30)]:
        g = at(FOOT, .02)(y+.5)
        seams.append(([(-g, y+g*k), (0, y), (g, y+g*k)], False))
    for y in (-2.05, 2.35, 5.95, 12.15, 15.6):
        cut(y, at(FOOT, .02), strip)
    for y in (-.75, 3.3, 7.4, 9.9, 13.45, 16.6):
        cut(y, strip, at(LIP), .34)
    for y in (.15, 5.35, 13.35):
        cut(y, at(COAMING), face, -.24)
    for y in (-1.9, 3.95, 10.55, 15.75):
        cut(y, face, foot, .40)
    for y in (-3.0, 1.55, 6.9, 11.4, 14.9):
        cut(y, foot, band, .30)
    for y in (-13.2, -10.7, -8.2, -5.7, -3.4, -1.1, 1.2, 3.5, 5.8, 8.1, 10.4, 12.7, 15.0, 16.5):
        cut(y, band, at(RIM), .36)
    # Forward: flank under the glazing, and the shoulder in front of the drive.
    for y in (-11.5, -7.55):
        cut(y, glazing, valley, .10)
    cut(-5.55, valley, band, .24)
    for y in (-12.4, -8.95):
        cut(y, valley, band, .30)
    cut(-16.9, valley, at(RIM), .30)
    for y, k in [(-17.35,.34),(-15.45,.34)]:
        n = valley(y+.9)
        seams.append(([(-n, y+n*k), (0, y), (n, y+n*k)], False))
    # The web between body and drive housing.
    both(run(at(LIP), TRENCH[1], 18.9), seams)
    for c in covers():
        seams.append((c, True))
    seams.append((escape_ring(), True))
    return seams, creases


def outline():
    rows = [BOW+.14*i for i in range(32)]+[BOW+.5*i for i in range(9, 80)]
    side = [(girth(y)[RIM], y) for y in rows if y < 17.1]
    aft = [(at(RIM)(17.25), 17.25), (at(GLOVE)(18.14), 18.14), (at(CROWN)(18.46), 18.46),
           (at(RIDGE)(17.45), 17.45), (at(COAMING)(17.32), 17.32), (at(LIP)(18.10), 18.10),
           (at(EDGE)(18.42), 18.42), (at(FOOT)(18.68), 18.68), (0, 18.72)]
    half = side+aft
    return [(0, BOW)]+half+[(-g, y) for g, y in reversed(half[:-1])]


def finish(g, y, area):
    """Material by function; neighbouring panels are never quite the same."""
    n = sin(g*12.9898+y*78.233)*43758.5453
    n = .16*(n-(int(n) if n > 0 else int(n)-1)-.5)
    if inside(escape_ring(), g, y):
        return graph, .62+n, 0
    if area < 1.6 and any(inside(c, g, y) for c in covers()):
        return graph, .74+n, -.0015
    a, cum = abs(g), girth(y)
    if a > cum[RIM]-edge_band(y)-.01 or y < -17.3:
        return ablator, .10+n*.5, 0                        # edge band and bow
    if y > -5 and a < cum[FOOT]+.02:
        return main, .60+n, 0
    if y > -3.3 and cum[EDGE]-.45 < a < cum[LIP]+.05:
        return graph, .28+n, 0                             # carapace edge strip
    if a > cum[CROWN]+.34 and a < cum[GLOVE]+.03:
        return main, .34+n, 0
    if y > -2 and cum[COAMING]-.1 < a <= cum[CROWN]+.36:
        return graph, .52+n, 0
    return main, .46+n, 0


@lru_cache(maxsize=1)
def _shelter():
    xs = [.25*i for i in range(43)]
    ys = [BOW+.25*i for i in range(151)]
    def height(x, y):
        if x > section(y)[RIM][0]:
            return -6.0
        a, b, c, d = TRENCH
        t = section(y)
        if a < y < b and t[LIP][0] < x < t[COAMING][0]:
            return inner(x, y)+.2
        return surface(flat(x, y)[0], y).z
    return Shelter([[height(x, y) for y in ys] for x in xs], ys[0], .25)


def shade(g, y):
    return _shelter()(surface(g, y).x, y)


# ---------------------------------------------------------------------------
# Trench. Plumbing between the cabin and the drives, laid over the inner hull.
FRAMES = [1.75+1.34*i for i in range(10)]


def tube(name, path, r, m, n=12, caps=True):
    """Round section swept along a path, shaded as one smooth pipe."""
    path = [Vector(p) for p in path]
    vs = []
    for i, p in enumerate(path):
        d = (path[min(i+1, len(path)-1)]-path[max(i-1, 0)]).normalized()
        u = d.cross(Vector((0, 0, 1))).normalized()
        v = u.cross(d)
        vs += [p+(u*cos(2*pi*j/n)+v*sin(2*pi*j/n))*r for j in range(n)]
    fs = [(i*n+j, (i+1)*n+j, (i+1)*n+(j+1) % n, i*n+(j+1) % n) for i in range(len(path)-1) for j in range(n)]
    ob = mesh(name, vs, fs, m, smooth=True)
    if caps:
        k = (len(path)-1)*n
        mesh(name+' end', vs[:n]+vs[k:], [tuple(range(n)), tuple(reversed(range(n, 2*n)))], m)
    return ob


def trench(s):
    lip = lambda y: section(y)[LIP][0]
    coam = lambda y: section(y)[COAMING][0]
    def bed(t, y, up=0.0):
        """Over the trench floor: 0 under the carapace lip, 1 at the housing."""
        x = blend(lip(y), coam(y), t)
        return Vector((s*x, y, inner(x, y)+up))

    def lane(t, up, a, b, step=.45):
        n = max(1, round((b-a)/step))
        return [bed(t(y) if callable(t) else t, y, up) for y in (blend(a, b, i/n) for i in range(n+1))]

    # Frames tie the housing to the cabin; the lines pass through their webs.
    for i, y in enumerate(FRAMES):
        ts = [-.32, -.05, .2, .45, .7, .95, 1.15]
        low = [bed(t, y, -.03) for t in ts]
        high = [bed(t, y, u) for t, u in zip(ts, (.44, .30, .25, .24, .25, .30, .42))]
        skin('Trench frame', low+high[::-1], gunmetal, (0, 1, 0), .035, .006)
        for a, b in zip(high, high[1:]):
            r = Vector((0, .055, 0))
            skin('Frame flange', [a-r, b-r, b+r, a+r], graph, (0, 0, 1), .014, .003)
        if i % 3 == 1:                                    # work lamp under the lip
            p = bed(-.12, y+.10, .52)
            box('Trench lamp body', p, (.10, .40, .05), carbon, .01)
            box('Trench lamp', p+Vector((s*.030, 0, -.027)), (.022, .32, .010), warm, .003)
    # Main bleed duct: lagged sections between bright clamped flanges.
    big = lambda y: .70-.02*sin(y)
    stops = [-.9]+FRAMES+[15.9]
    for k, (a, b) in enumerate(zip(stops, stops[1:])):
        tube('Bleed duct', lane(big, .25, a+.03, b-.03), .165, ablator if k % 4 != 2 else gunmetal, 18)
        for y in (a+.05, b-.05):
            tube('Duct flange', lane(big, .25, y-.022, y+.022, 1), .195, ti, 18)
        for j in range(1, 4) if k % 4 != 2 else ():
            y = blend(a, b, j/4)
            tube('Lagging band', lane(big, .25, y-.012, y+.012, 1), .171, graph, 18)
    # Smaller lines, with unions where they pass a frame.
    for t, r, m, up, a, b in [(.10,.050,ti,.13,-.15,15.7), (.21,.034,bronze,.10,-.30,15.7),
                              (.29,.034,gunmetal,.10,-.42,15.8), (.39,.060,graph,.12,-.56,15.8)]:
        tube('Trench line', lane(t, up+r, a, b), r, m, 10)
        for y in FRAMES[::2]:
            if a < y < b:
                tube('Line union', lane(t, up+r, y-.11, y-.05, 1), r*1.42, ti if m != ti else gunmetal, 8)
    # Equipment in some of the bays, no two alike.
    def unit(y, t, size, m, lift=.30, lid=None):
        c = bed(t, y, lift)
        slope = (bed(t+.12, y).z-bed(t-.12, y).z)/max(.05, abs(bed(t+.12, y).x-bed(t-.12, y).x))
        r = Vector((1, 0, slope*s)).normalized()
        up = r.cross(Vector((0, 1, 0))).normalized()
        w, l, d = size
        pts = [c+r*(u*w/2)+Vector((0, v*l/2, 0)) for u, v in ((-1,-.86),(-.8,-1),(.8,-1),(1,-.86),(1,.86),(.8,1),(-.8,1),(-1,.86))]
        skin('Trench unit', [p+up*(d/2) for p in pts], m, up, d, .014)
        if lid:
            skin('Unit lid', [c+(p-c)*.80+up*(d/2+.014) for p in pts], lid, up, .02, .005)
        return c, r, up
    bays = [(3.75,.27,(.52,.74,.24),graph,.40,gunmetal), (7.75,.24,(.44,.92,.26),carbon,.41,graph),
            (10.4,.27,(.50,.60,.22),carbon,.40,gunmetal), (13.1,.26,(.46,.86,.24),graph,.40,carbon)]
    if s < 0:
        bays = [(5.05,.26,(.50,.84,.24),carbon,.40,graph), (9.05,.27,(.50,.66,.24),graph,.40,gunmetal),
                (11.75,.25,(.46,.90,.24),gunmetal,.41,graph)]
    for y, t, size, m, lift, lid in bays:
        unit(y, t, size, m, lift, lid)
    # Finned coolers clamped round the duct.
    for y in (2.42, 6.44, 11.8) if s > 0 else (3.76, 7.78, 13.14):
        for j in range(9):
            v = y-.36+.09*j
            c = bed(big(v), v, .25)
            pts = [c+Vector((a*.29, 0, b*.25)) for a, b in ((-1,-.7),(-.7,-1),(.7,-1),(1,-.7),(1,.7),(.7,1),(-.7,1),(-1,.7))]
            skin('Duct cooler fin', pts, bronze if j in (0, 8) else gunmetal, (0, 1, 0), .012, 0)
    # The skin's edge is turned down and stiffened along both sides.
    for curve, a, b, d in ((lip, TRENCH[0], TRENCH[1], -1), (coam, TRENCH[2], TRENCH[3], 1)):
        k = LIP if d < 0 else COAMING
        rows = run(at(k), a, b, .5)
        n = lambda g, y, o, z: on_skin(s*(g+o), y, z)
        for (g0, y0), (g1, y1) in zip(rows, rows[1:]):
            quad = [n(g0, y0, 0, -.155), n(g1, y1, 0, -.155), n(g1, y1, d*.14, -.155), n(g0, y0, d*.14, -.155)]
            skin('Coaming return', quad, graph, (0, 0, -1), .006, 0)


def radiators(s):
    """Fins run fore and aft, in line with the chase view and the airflow."""
    a, b = RADIATORS
    lo, hi = at(FOOT, .26), at(EDGE, -.62)
    n = 10
    edge = lambda f, y: (blend(lo(y), hi(y+.5*f), f), y+.5*f)
    pt = lambda f, y, z: on_skin(s*edge(f, y)[0], edge(f, y)[1], z)
    rows = [blend(a+.03, b-.03, i/9) for i in range(10)]
    vs = [pt(f, y, -.142) for y in rows for f in (0, 1)]
    mesh('Radiator bed', vs, [(i, i+1, i+3, i+2)[::s] for i in range(0, 18, 2)], seal)
    for j in range(n):
        f = (j+.5)/n
        vs = [pt(f+dx, y, z) for y in rows for dx, z in ((-.013,-.142),(-.009,-.014),(.009,-.014),(.013,-.142))]
        fs = [(i*4+k, i*4+k+1, i*4+k+5, i*4+k+4)[::s] for i in range(9) for k in range(3)]
        fs += [(0,1,2,3)[::-s], (36,37,38,39)[::s]]
        mesh('Radiator fin', vs, fs, gunmetal)
    for y in (blend(a, b, .27), blend(a, b, .52), blend(a, b, .77)):
        quad = [pt(f, y+v, -.040) for f, v in ((.0,-.028),(1,-.028),(1,.028),(.0,.028))]
        skin('Radiator tie', quad, gunmetal, (0, 0, 1), .005, 0)


def shutters(s):
    """Heat shutters over the drive's own radiator, flush when closed."""
    side = 'stbd' if s > 0 else 'port'
    a, b = SHUTTERS[0]-.08, SHUTTERS[-1]+.68
    lo, hi = at(RIDGE, .215), at(RIDGE, 1.065)
    for n, y in enumerate(SHUTTERS):
        pivot = on_skin(s*(lo(y)+hi(y))/2, y+.03, -.05)
        h.moving('louver-%s-%d' % (side, n), pivot)
        # A thin face on a dark carrier. Bevels here are less than a pixel in
        # the chase view, and the sun would pick them out one at a time.
        leaf = lambda e, z: [on_skin(s*g(v)+a*e*s, v+b*e, z) for g, v, a, b in
                             ((lo, y, 1, 1), (hi, y, -1, 1), (hi, y+.645, -1, -1), (lo, y+.645, 1, -1))]
        skin('Heat shutter', leaf(0, -.004), graph, (0, 0, 1), .005, 0)
        skin('Shutter carrier', leaf(.018, -.010), seal, (0, 0, 1), .026, 0)
        h.section = 'exterior'
    lane = lambda z, m, u, v, y0, y1: skin('Drive radiator', [on_skin(s*blend(lo(y), hi(y), f), y, z) for f, y in
                                           ((u, y0), (v, y0), (v, y1), (u, y1))], m, (0, 0, 1), .012, 0)
    lane(-.150, seal, 0, 1, a, b)
    for y in SHUTTERS:
        for j in range(5):
            lane(-.128, thermal, .06, .94, y+.05+.115*j, y+.115+.115*j)


# ---------------------------------------------------------------------------
# Tail fins, canted outboard on the drive housings.
FIN = dict(root=7.14, sink=.12, lean=radians(33), height=2.64, start=11.35)
FIN_PLAN = [(0, 0, 4.60, .150), (.5, .96, 4.77, .128), (2.26, 3.70, 5.50, .058), (2.64, 4.46, 5.62, .034)]


@lru_cache(maxsize=None)
def fin_foot(i):
    y = FIN['start']+i*.05
    x = FIN['root']-.034*(y-FIN['start'])
    return surface(flat(x, y)[0], y).z-FIN['sink']


def fin_row(a):
    for p, q in zip(FIN_PLAN, FIN_PLAN[1:]):
        if a <= q[0] or q is FIN_PLAN[-1]:
            t = (a-p[0])/(q[0]-p[0])
            return [blend(p[i], q[i], t) for i in (1, 2, 3)]


def fin_point(s, face, a, y):
    """Height up the blade and distance aft; face is 1 outboard, -1 inboard."""
    le, te, half = fin_row(a)
    c = max(0, min(1, (y-FIN['start']-le)/(te-le)))
    t = .016+half*max(0, (c/.34)*(2-c/.34) if c < .34 else 1-((c-.34)/.66)**1.7)
    lean = FIN['lean']
    x = FIN['root']-.034*(y-FIN['start'])+a*sin(lean)+face*t*cos(lean)
    i = max(0, min(100, (min(y, FIN['start']+4.6)-FIN['start'])/.05))     # the foot follows the housing
    z = blend(fin_foot(int(i)), fin_foot(int(i)+1), i-int(i))
    return Vector((s*x, y, z+a*cos(lean)-face*t*sin(lean)))


def fin(s):
    y0 = FIN['start']
    le, te = (lambda a: y0+fin_row(a)[0]), (lambda a: y0+fin_row(a)[1])
    H = FIN['height']
    levels = [0, .5, 1.3, 2.26, H]
    rim = [(a, le(a)+.012) for a in levels]+[(a, te(a)-.012) for a in reversed(levels)]
    hinge = lambda a: te(a)-blend(1.34, .56, a/H)
    front = lambda a: le(a)+blend(.42, .20, a/H)
    low, high = .46, 2.16                                # rudder, between a fixed foot and the cap
    seams = [([(a, front(a)) for a in (0, .5, 1.3, 2.16)]+[(H, front(H)+.02)], False),
             ([(a, hinge(a)) for a in (low, 1.3, high)], False),
             ([(low, hinge(low)), (low, te(low)+.03)], False),
             ([(high, front(high)), (high, te(high)+.03)], False),
             ([(1.16, front(1.16)), (1.28, hinge(1.28))], False)]
    def tint(a, y, area):
        n = .10*sin(a*31+y*17)
        if y < front(a):
            return ablator, .08+n*.4, 0
        if y > hinge(a) and low < a < high:
            return graph, .34+n, 0
        return (graph, .22+n, 0) if a > high else (main, .52+n, 0)
    for face in (1, -1):
        Skin(lambda a, y: fin_point(s, face, a, y), rim, seams, [], [], tint, gap=.008, lip=.006, depth=.013,
             spacing=.5, bed=.035, chart=True, flip=face*s > 0,
             shade=lambda a, y: .5*max(0, 1-a/.5)**2).build(mesh, seal)
    # Rolled edges and the tip close the two faces.
    def close(name, path, m):
        vs = [fin_point(s, face, a, y) for a, y in path for face in (1, -1)]
        mesh(name, vs, [(i, i+1, i+3, i+2) for i in range(0, len(vs)-2, 2)], m)
    fine = [H*i/12 for i in range(13)]
    close('Fin leading edge', [(a, le(a)) for a in fine], ti)
    close('Fin trailing edge', [(a, te(a)) for a in fine], tile)
    close('Fin tip', [(H, blend(le(H), te(H), i/6)) for i in range(7)], tile)
    # Position light let into the tip, and a formation strip on both faces.
    for face in (1, -1):
        up = Vector((s*face*cos(FIN['lean']), 0, -face*sin(FIN['lean'])))
        strip = [fin_point(s, face, a, y0+y)+up*.012 for a, y in ((1.62,3.36),(1.67,3.36),(1.67,4.16),(1.62,4.16))]
        skin('Formation strip', strip, h.boarding, up, .014, .002)
    tip = fin_point(s, 1, H, te(H)-.40).lerp(fin_point(s, -1, H, te(H)-.40), .5)
    rod('Fin position light', tip+Vector((0, -.20, .012)), tip+Vector((0, .20, .012)), .030, h.nav_green if s > 0 else h.nav_red, 12, .020)
    # Fillet where the blade enters the housing, run out to nothing at the ends.
    n = 20
    for face in (1, -1):
        vs = []
        for i in range(n+1):
            y = blend(le(0)+.16, te(0)-.02, i/n)
            wide = max(.02, sin(pi*i/n))**.5
            foot = FIN['sink']/cos(FIN['lean'])
            up = fin_point(s, face, foot+.17*wide, max(y, le(foot+.17*wide)))
            low = fin_point(s, face, foot, y)
            out = abs(low.x)+face*(.15*wide+(.05 if face > 0 else 0))
            q = on_skin(s*flat(out, y)[0], y, .003)
            mid = (up+q+low*2)/4
            vs += [q, mid, up]
        fs = [(i*3+k, i*3+k+1, i*3+k+4, i*3+k+3) for i in range(n) for k in (0, 1)]
        mesh('Fin fillet', vs, fs if s*face < 0 else [f[::-1] for f in fs], graph, smooth=True)


# ---------------------------------------------------------------------------
def foil_top(x, y):
    """Upper face of the moving panel, spread."""
    u = x-h.WING_PIN.x
    W = h.WING
    i = next((k for k in range(len(W)-2) if u <= W[k+1][0]), len(W)-2)
    f = (u-W[i][0])/(W[i+1][0]-W[i][0])
    le, te, th = (blend(W[i][k], W[i+1][k], f) for k in (1, 2, 3))
    t = max(0, min(1, (y-h.WING_PIN.y-le)/(te-le)))
    return h.WING_PIN.z+.065*u+th*(.15+.82*sin(pi*t)**.62)


def wing_skin(s):
    """Fitted upper skin of the moving panel, in its spread position."""
    h.section = 'wing-stbd' if s > 0 else 'wing-port'
    le, te = (lambda x: h.foil_plan(x)[0]), (lambda x: h.foil_plan(x)[1])
    root, tip = 7.18, 18.10
    def edge(f, a, b):
        return [(x, f(x)) for x in [a]+[h.WING_PIN.x+r[0] for r in h.WING if a < h.WING_PIN.x+r[0] < b]+[b]]
    rim = edge(lambda x: le(x)+.03, root, tip)+edge(lambda x: te(x)-.03, root, tip)[::-1]
    front = lambda x: le(x)+.74-.034*(x-root)
    hinge = lambda x: te(x)-(1.95-.125*(x-root))
    seams = [edge(front, root, 17.3)+[(17.7, te(17.7)-.02)], edge(hinge, 8.9, 16.9)+[(17.2, te(17.2))]]
    for x in (10.1, 12.3, 14.6, 16.4):              # leading panels, square to the edge
        seams.append([(x, le(x)+.02), (x-.40, front(x-.40))])
    for x in (8.9, 11.35, 13.6, 15.4):              # flaps
        seams.append([(x, hinge(x)), (x+.06, te(x+.06)-.02)])
    def rib(x, k):                                  # spar box
        a, b = front(x), hinge(x+.9*k/.16)
        return [(x, a), (x+.9*k/.16, b)]
    seams += [rib(10.9, .10), rib(13.2, .10), rib(15.3, .06)]
    boxes = [(9.7, 3.3, .72, 1.1), (12.2, 5.1, .52, .70)]
    flip = lambda path: [(s*x, y) for x, y in path]
    seams = [(flip(p), False) for p in seams]+[(hatch(s*x, y, w, l), True) for x, y, w, l in boxes]
    def tint(x, y, area):
        x = abs(x)
        n = .12*abs(sin(x*31.7+y*12.3))
        if y < front(x) or x > 17.3:
            return ablator, .06+n, 0
        if area < 1.1 and any(inside(hatch(a, b, w, l), x, y) for a, b, w, l in boxes):
            return graph, .74, 0
        return (graph, .30+n, 0) if y > hinge(x) else (main, .50+n, 0)
    Skin(lambda x, y: Vector((x, y, foil_top(abs(x), y)+.015)), flip(rim), seams, [], [], tint, gap=.008, lip=.007,
         depth=.0135, spacing=.5, bed=.04, chart=True, shade=lambda x, y: .55*max(0, 1-(abs(x)-9.6)/1.6)**2).build(mesh, seal)
    # Hinge fairings carry the flaps.
    for x in (10.3, 12.5, 14.6):
        y = hinge(x)
        rows = [(-.34, .004, .018), (-.10, .050, .046), (.22, .058, .052), (.70, .034, .030), (1.0, .006, .010)]
        vs = [Vector((s*(x+u*w), y+v, foil_top(x+u*w, y+v)+.013+z)) for v, w, k in rows
              for u, z in ((-1, 0), (-.6, k), (.6, k), (1, 0))]
        fs = [(i*4+j, i*4+j+1, i*4+j+5, i*4+j+4)[::s] for i in range(4) for j in range(3)]
        mesh('Flap track', vs, fs, graph, smooth=True)
    h.section = 'exterior'


# ---------------------------------------------------------------------------
def letter(text, g, y, size, turn=0, pigment=ink, weight=.018, lift=.0035):
    """Paint laid on the skin, centred on (g, y). It reads across the ship, seen
    from astern, or with `turn` along it, seen from abeam."""
    ob = stencil(text, (0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), size, pigment, weight)
    wide = max(v.co.x for v in ob.data.vertices)
    for v in ob.data.vertices:
        a, b, _ = v.co
        a -= wide/2
        # Design space is a mirror image, so each side reads the other way here.
        v.co = on_skin(*((g+a, y-b) if not turn else (g+b, y+a) if g < 0 else (g-b, y-a)), lift)
    ob.data.flip_normals()                                 # and the layout turns the faces over
    return ob


def hem():
    """The skin ends in a rolled edge over the stern, thick enough to read."""
    half = [p for p in outline() if p[0] >= 0 and p[1] > 17]
    path = [(-g, y) for g, y in half]+half[-2::-1]
    path = [(p[0]+(q[0]-p[0])*i/4, p[1]+(q[1]-p[1])*i/4) for p, q in zip(path, path[1:]) for i in range(4)]+[path[-1]]
    rows = []
    for i, (g, y) in enumerate(path):
        a, b = path[max(0, i-1)], path[min(len(path)-1, i+1)]
        d = Vector((b[0]-a[0], b[1]-a[1])).normalized()
        n = Vector((d.y, -d.x))                            # inboard, away from the edge
        if n.y > 0 and abs(n.y) > .2:
            n.negate()
        rows.append([on_skin(g+n.x*u, y+n.y*u, z) for u, z in
                     ((.004,-.010), (-.022,-.030), (-.026,-.085), (-.004,-.120), (.14,-.125), (.17,-.06))])
    vs = [p for r in rows for p in r]
    for k in range(5):
        fs = [(i*6+k, i*6+k+1, i*6+k+7, i*6+k+6) for i in range(len(rows)-1)]
        mesh('Stern hem', vs, fs, ti if k == 1 else carbon, smooth=True)


def silhouette():
    """Faces of the distant hull: [(points, material)] for the starboard side."""
    ys = [h.CANOPY_AFT, -2.8, .4, 2, 5.2, 8.5, 10, 12.2, 14, 15.5, 16.6, 17.6]
    rows = [[Vector((x, y, z)) for x, z in section(y)] for y in ys]
    tail = {LIP: 18.1, COAMING: 17.6, RIDGE: 17.6, GLOVE: 18.1, RIM: 17.6}
    rows.append([Vector((x, y, z)) for k in range(10) for y in [tail.get(k, 18.5)] for x, z in [section(y)[k]]])
    for a, b in zip(rows, rows[1:]):
        for k in range(9):
            dark = k == LIP and TRENCH[0] < (a[0].y+b[0].y)/2 < TRENCH[3]
            yield [a[k], a[k+1], b[k+1], b[k]], seal if dark else graph if k in (EDGE, COAMING, RIDGE) else main
    y0, H = FIN['start'], FIN['height']
    for face in (1, -1):
        for lo, hi in ((0, 2.26), (2.26, H)):
            pts = [fin_point(1, 0, a, y0+fin_row(a)[i]) for a, i in ((lo, 0), (lo, 1), (hi, 1), (hi, 0))]
            yield pts[::face], main


def fittings():
    # Escape hatch: recessed release, hinges and hand rails either side.
    x, y, w, l = ESCAPE
    for u, v, a, b in ((0, l*.30, .20, .07), (0, l*.30, .10, .025)):
        pts = [on_skin(x+u+p*a/2, y+v+q*b/2, .008 if b > .05 else .013) for p, q in ((-1,-1),(1,-1),(1,1),(-1,1))]
        skin('Hatch release', pts, seal if b > .05 else ti, (0, 0, 1), .014, .001)
    for u in (-.26, .26):
        a, b = on_skin(x+u, y-l/2-.05, .016), on_skin(x+u, y-l/2+.07, .016)
        rod('Hatch hinge', a, b, .020, gunmetal, 10)
    for s in (-1, 1):
        g = s*(w/2+.20)
        path = [on_skin(g, y-.42, .0), on_skin(g, y-.40, .075), on_skin(g, y, .080), on_skin(g, y+.40, .075), on_skin(g, y+.42, .0)]
        tube('Hand rail', path, .015, ti, 8)
        for i in range(4):                                # steps down the shoulder
            v = y+.75
            g = s*(at(FOOT, .30+.42*i)(v))
            pts = [on_skin(g+p*.05, v+q*.16, .009) for p, q in ((-1,-1),(1,-1),(1,1),(-1,1))]
            skin('Step', pts, seal, normal(g, v), .016, .002)
    # Star tracker and beacon on the spine.
    c = on_skin(0, 5.0)
    n = normal(0, 5.0)
    rod('Beacon foot', c-n*.02, c+n*.018, .105, graph, 32)
    rod('Beacon', c+n*.018, c+n*.075, .062, h.nav_red, 24, .045)
    # Blade aerials.
    for g, y, tall in ((0, 8.7, .42), (0, 13.2, .30)):
        p = on_skin(g, y)
        vs = [p+Vector((dx, dy, dz)) for dz, a, b, w in ((-.01, 0, .46, .020), (tall, .30, .56, .009))
              for dx, dy in ((0, a), (w, blend(a, b, .35)), (0, b), (-w, blend(a, b, .35)))]
        mesh('Blade aerial', vs, [(i, (i+1) % 4, (i+1) % 4+4, i+4) for i in range(4)]+[(4, 5, 6, 7)], ablator)


def markings():
    for s in (-1, 1):
        mid = lambda y: (at(CROWN, .34)(y)+at(GLOVE)(y))/2
        letter('HALCYON VII', s*(mid(7.3)+.16), 7.3, .44, 1)
        letter('EXPEDITION SURVEYOR   /   HX-2291', s*(mid(7.3)+.40), 7.3, .105, 1)
        letter('NO STEP', s*at(EDGE, -.22)(9.2), 9.2, .085, 1)
        letter('NO STEP', s*at(RIDGE, .10)(4.4), 4.4, .085, 1)
    letter('RESCUE', 0, ESCAPE[1]+.98, .10, 0, ochre)
    letter('HX-2291', 0, 16.3, .46)


def build():
    seams, creases = layout()
    Skin(surface, outline(), seams, creases, openings(), finish, gap=.010, lip=.013,
         depth=.047, well=.16, chart=True, shade=shade).build(mesh, seal)
    hem()
    for s in (-1, 1):
        trench(s)
        radiators(s)
        shutters(s)
        fin(s)
        wing_skin(s)
    fittings()
    markings()
