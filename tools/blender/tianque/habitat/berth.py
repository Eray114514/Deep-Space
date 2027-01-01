"""The bed: platform with drawers, panel at its foot, padded head with the niche for the
lamp and the wrist unit, and the bedclothes that drape.py has solved."""
import drape
from joinery import *

U0, W0, U1, W1 = BED
PAD = .078                                 # how far the padding of the head stands off the wall
NICHE = (5.545, .975, 6.075, 1.330)        # w0, y0, w1, y1 in the left wall
DEEP = .155


def build(k):
    k.group = 'Cabin'
    platform(k)
    foot(k)
    head(k)
    niche(k)
    clothes(k)


def platform(k):
    y0, y1 = .085, TRAY
    # set back plinth with a faint light in its toe
    k.box((U0 - .08, 0, -(W1 + .07)), (U1, y0, -(W0 + .055)), 'dark', UMBER, only=['+z', '+x'])
    with k.behind(W0):
        a, b = -U1, -U0 + .08
        # carcass edge, then three fronts that stand a joint apart
        k.sheet(rect(a, y0, b, y1), -.024, 'dark', UMBER)
        thirds = [a + .004, a + .700, a + 1.396, b]
        with k.along('x'):
            k.slab((a, y1 - .002, -.030), (b, y1 + .030, .012), 'wood', WALNUT, .0035, 3)
            for x0, x1 in zip(thirds, thirds[1:]):
                o = offset(rect(x0, y0 + .004, x1, y1 - .006), .0018)
                m = (x0 + x1) / 2
                pull = rounded(m - .075, y1 - .062, m + .075, y1 - .036, .0129, 7)
                k.plate(o, 0, .020, 'wood', WALNUT, .0018, [pull])
                k.finger(m - .075, y1 - .062, m + .075, y1 - .036, 0, .015)
    # mattress tray, seen as a dark line between wood and sheet
    k.box((U0 - .08, y1 + .028, -(W1 + .07)), (U1 + .002, y1 + .029, -(W0 + .004)), 'dark', UMBER, only=['+y'])


TRAY = .395


def foot(k):
    """A board between bed and desk: high enough to stop a quilt, low enough for the view."""
    with k.along('y'):
        k.slab((U1 + .008, 0, -(W1 + .072)), (U1 + .040, .925, -(W0 - .010)), 'wood', WALNUT, .0045, 3)
    k.box((U1 + .0395, .0, -(W1 + .07)), (U1 + .0405, .07, -(W0 - .004)), 'dark', UMBER, only=['+x'])


def head(k):
    """Upholstered panels on the wall: three beside and under the niche, a seam between them."""
    n0, y0, n1, y1 = NICHE
    with k.leftward(CABIN[0]):
        a, b, lo, hi = 5.442, W1 + .06, .40, 1.62
        k.sheet(rect(a, 0, b, CANOPY_Y_), .002, 'dark', UMBER, [rect(n0 - .012, y0 - .012, n1 + .012, y1 + .012)])
        gap = .0035
        cells = [((a, lo, b, y0 - .014), None), ((a, y0 - .014, n0 - .014, hi), None), ((n1 + .014, y0 - .014, b, hi), None), ((n0 - .014, y1 + .014, n1 + .014, hi), None)]
        for (x0, v0, x1, v1), _ in cells:
            padded(k, x0 + gap / 2, v0 + gap / 2, x1 - gap / 2, v1 - gap / 2, PAD if v1 < 1.0 else PAD * .62)
        with k.along('x'):
            k.slab((a, hi + .002, 0), (b, hi + .026, PAD * .62 + .006), 'wood', WALNUT, .003, 3)
        k.plate(offset(rect(a, hi + .028, b, CANOPY_Y_ + .0), .002), .016, .014, 'panel', CHALK, .002)


CANOPY_Y_ = 2.235


def padded(k, x0, y0, x1, y1, h, fin='wool', col=FELT, pull=.012, edge=.022):
    """A stretched cover over foam: full in the middle, drawn down to a tight edge."""
    nx, ny = max(6, round((x1 - x0) / .035)), max(6, round((y1 - y0) / .035))
    ease = lambda t, n: .5 - .5 * math.cos(math.pi * t)
    xs, ys = [], []
    for out, lo, hi, n in ((xs, x0, x1, nx), (ys, y0, y1, ny)):
        e = min(edge, (hi - lo) * .3)
        out += [lo + e * (1 - math.cos(math.pi / 2 * i / 5)) for i in range(5)] + [lo + e + (hi - lo - 2 * e) * i / n for i in range(n + 1)] + [hi - e * (1 - math.cos(math.pi / 2 * (4 - i) / 5)) for i in range(5)]
    pts, uv = [], []
    for y in ys:
        for x in xs:
            d = min(x - x0, x1 - x, y - y0, y1 - y)
            e = min(edge, (x1 - x0) * .3, (y1 - y0) * .3)
            r = min(1, d / e)
            z = h - e + e * math.sqrt(max(0, 1 - (1 - r) ** 2))
            z += pull * (min(1, (x - x0) / .16) * min(1, (x1 - x) / .16) * min(1, (y - y0) / .16) * min(1, (y1 - y) / .16)) ** .6
            pts.append((x, y, z)); uv.append((x, y))
    n = len(xs)
    faces = [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(len(ys) - 1) for i in range(n - 1)]
    k.solid('pad', pts, faces, fin, col, [uv[i] for f in faces for i in f])
    o = rect(x0, y0, x1, y1)
    k.band(o, o, 0, h - min(edge, (x1 - x0) * .3, (y1 - y0) * .3), fin, col)


def niche(k):
    """Walnut box in the wall: a shelf, a reading lamp on a joint, the cradle of the wrist unit."""
    n0, y0, n1, y1 = NICHE
    with k.leftward(CABIN[0]):
        t = .010
        front = PAD * .62 + .004
        hole, outer = rounded(n0, y0, n1, y1, .022, 6), rounded(n0 - t, y0 - t, n1 + t, y1 + t, .030, 6)
        with k.along('z'):
            k.plate(outer, front, .010, 'wood', WALNUT, .0022, [hole], skip=True)
            k.band(outer, outer, -.01, front - .002, 'wood', WALNUT)
            k.band(hole, hole, front - .002, -DEEP, 'wood', WALNUT)
        with k.along('x'):
            k.sheet(hole, -DEEP, 'wood', tuple(c * .85 for c in WALNUT))
        # light hidden behind the upper edge
        with k.lit('Cabin.bed'), k.frame((0, y1 - .0012, 0), (1, 0, 0), (0, 0, 1)):
            k.box((n0 + .05, front - .034, -.0005), (n1 - .05, front - .028, .009), 'dark', UMBER)
            k.sheet(rect(n0 + .055, -.030, n1 - .055, -.022), .0005, 'lamp', tuple(c * .8 for c in WARM))
            k.lamp(((n0 + n1) / 2, -.026, .003), (0, -.45, 1), WARM, .85, n1 - n0 - .12, .008, 150)
        reading_lamp(k, n0 + .105, y1 - .020, front)
        cradle(k, n1 - .185, y0, -.062)
        # a glass of water, half drunk, and a thin book with its spine to the wall
        with k.at(n0 + .100, y0, -.075):
            k.rest('glass', .02, 0, 0)
            k.turned((0, 0, 0), [(.026, 0), (.030, .004), (.0335, .10), (.0322, .10), (.029, .012), (0, .010)], 'ceramic', (.50, .56, .57), 36)
        book(k, n0 + .235, y0, -.085, .118, .017, .172, (.085, .105, .115), 6)
    k.anchor('niche', at=(CABIN[0], 1.1, -5.8), look=(1, 0, 0))


def reading_lamp(k, x, y, z):
    """A small head on a ball joint under the roof of the niche, bent down to the pillow."""
    k.turned((x, y + .0195, z - .070), [(.021, 0), (.021, .004), (.018, .007), (.0065, .009), (.0055, .020), (0, .020)], 'brass', BRASS, 32, (0, -1, 0))
    a = np.array([x, y - .006, z - .070]); d = np.array([.30, -.62, .62]); d /= np.linalg.norm(d)
    k.sphere(tuple(a), .0085, 'brass', BRASS, 20, 10)
    b = a + d * .010
    k.turned(tuple(b), [(.0075, 0), (.0165, .006), (.0195, .014), (.0200, .052), (.0192, .054), (.0178, .053), (.0172, .042), (0, .042)], 'dark', UMBER, 36, tuple(d))
    with k.lit('Cabin.bed'):
        k.turned(tuple(b + d * .0425), [(.0168, 0), (0, .0002)], 'lamp', WARM, 28, tuple(d))
        p = b + d * .058
        k.light('spot', tuple(p), tuple(d), WARM, 15, size=.016, spread=math.radians(96), blend=.7, group='Cabin.bed')


def cradle(k, x, y, z):
    """Where the wrist unit sleeps: a leather pad, a low saddle, one line of light."""
    with k.lying(x, y, z):
        k.plate(rounded(-.056, -.044, .056, .044, .012, 6), .007, .007, 'dark', GRAPHITE, .002)
        k.plate(rounded(-.049, -.037, .049, .037, .008, 6), .0085, .0025, 'leather', HIDE, .0016)
    # the saddle: half a drum on its side, for the band to go round
    with k.at(x, y + .0085, z):
        pts = arc(0, .0, .026, 12, 168, 18)
        out = [(-.0275, 0), *[(-q[0], q[1] * 1.30) for q in pts], (.0275, 0)]
        k.new()
        with k.whole():
            k.prism([(a, b) for a, b in reversed(out)], -.017, .017, 'leather', HIDE)
        k.box((-.006, .0338 + .0002, -.010), (.006, .0344, .010), 'brass', BRASS)
        k.sheet([(-.020, .0032), (.020, .0032), (.020, .0044), (-.020, .0044)], .0178, 'signal', tuple(c * .8 for c in ICE))
        k.anchor('wrist.cradle', at=(0, .036, 0), look=(0, 0, 1))


def book(k, x, y, z, w, t, h, col, seed):
    """Lies flat: boards, a block of pages set back, a rounded spine."""
    k.rest('book', x, y, z)
    with k.whole():
        k.slab((x - w / 2, y, z - h / 2), (x + w / 2, y + .0022, z + h / 2), 'canvas', col, .0009)
        k.slab((x - w / 2, y + t - .0022, z - h / 2), (x + w / 2, y + t, z + h / 2), 'canvas', col, .0009)
        k.slab((x - w / 2 - .001, y + .0004, z - h / 2), (x - w / 2 + .0024, y + t - .0004, z + h / 2), 'canvas', col, .0012)
    k.slab((x - w / 2 + .002, y + .002, z - h / 2 + .003), (x + w / 2 - .004, y + t - .002, z + h / 2 - .003), 'paper', (.62, .58, .50), .0004, 1)


def clothes(k):
    p, f, uv, _ = drape.get('sheet')
    k.solid('sheet', p, f, 'linen', SHEET, uv)
    # under the hem of the sheet the mattress itself
    k.slab((U0 + .004, TRAY + .030, -(W1 - .004)), (U1 - .004, BED_TOP - .10, -(W0 + .006)), 'canvas', (.42, .41, .39), .02, 4)
    p, f, uv, _ = drape.get('pillow')
    k.solid('pillow', p, f, 'linen', tuple(c * 1.03 for c in SHEET), uv)
    p, f, uv, mark = drape.get('off')
    with k.into('QuiltOff'):
        line = lambda s: round(s / 1.2 * 98 - .5) % 14 in (4, 6)          # two threads' breadth of cells, along its length
        k.solid('quilt', p, f, 'linen', [QUILT_IN if m else QUILT_LINE if line(uv[4 * i:4 * i + 4, 0].mean()) else QUILT for i, m in enumerate(mark)], uv)
