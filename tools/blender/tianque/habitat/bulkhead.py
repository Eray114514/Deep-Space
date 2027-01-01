"""The pressure door at either end of the corridor.

The corridor itself narrows to it in three steps, so that there is no wall round the
door, only frame. Behind the second step burns a line of light one does not see; it
grazes the leaves, and their depth is read from that. Two leaves of painted steel meet
in a seam with a jog in it. Each is a slab with two plates on it, folded out a little
towards the seam, and a bar that holds it shut: it comes out of the frame at the height
of the handrail, so that the line of the walls goes on across the end of the corridor.
Gaps are narrow and edges keen, the paint is one paint. Broad bevels, pale rims and
black outlines made a toy of it.

Drawn in the frame of the end wall: X across the corridor, Y up, Z back along it, nought
where the plan says the corridor ends. `d` is how far something stands in from its walls.
"""
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

from fittings import *

CAST = (.118, .116, .111)                  # the frame
WORN = (.190, .187, .178)                  # its edges
DEEP = (.036, .036, .036)
HIDE = (.056, .056, .054)
NEXT = (.020, .020, .020)                  # what lies next to the light: pale, it would outshine the door
SLABS = (.142, .140, .134)                 # the leaves
PAINT = (.232, .229, .219)                 # the plates on them
LOWER = (.200, .197, .188)
LOCK = (.070, .069, .067)                  # the bar
STEP = [(-.05, .100), (.070, .100), (.0770, .0965), (.080, .090), (.080, -.085), (.086, -.094), (.156, -.094), (.1630, -.0975), (.166, -.104), (.166, -.190), (.136, -.204), (.136, -.236), (.136, -.282)]
TONE = [CAST, CAST, WORN, CAST, WORN, CAST, CAST, WORN, CAST, DEEP, None, DEEP]
# the third step: low enough for the light to pass over it to the very edge of the leaves, or they look padded
LAST = [(.136, -.282), (.155, -.282), (.185, -.282), (.222, -.282), (.2290, -.2855), (.232, -.292), (.232, -.410)]
DOOR = .234
BAR = (.893, 1.012)                        # the bar that holds it shut: the gap of the handrail, and a little more
BASE, SLAB, PLATE = -.400, -.346, -.322    # faces of the three layers
JOG = (1.22, 1.35, .065)                   # the seam crosses over between these heights, by this much to either side
GAP = .006                                 # half the gap between the leaves


def corner(d):
    """Half breadth, height, chamfer above, chamfer below."""
    return W / 2 - d, TOP - d, HR + .80 * d, .07 + .90 * d


def mouth(d, cuts=()):
    """The opening from the floor on the left, up, over and down again. `cuts`: heights where its sides are divided."""
    hw, top, ct, cb = corner(d)
    r = .030
    p = fillet([(-hw + cb, -.01), (-hw, cb), (-hw, top - ct), (-hw + ct, top), (hw - ct, top), (hw, top - ct), (hw, cb), (hw - cb, -.01)], [0, r, r, r, r, r, r, 0], 3)
    i = next(i for i, (a, b) in enumerate(zip(p, p[1:])) if b[1] - a[1] > .5)
    j = next(i for i, (a, b) in enumerate(zip(p, p[1:])) if a[1] - b[1] > .5)
    return [*p[:i + 1], *[(-hw, y) for y in cuts], *p[i + 1:j + 1], *[(hw, y) for y in reversed(cuts)], *p[j + 1:]]


def sweep(k, a, b, fin, col, keep=lambda p, q: True, cuts=()):
    """The strip between two lines of the section, seen from inside."""
    p, q = mouth(a[0], cuts), mouth(b[0], cuts)
    n = len(p)
    faces = [(j, n + j, n + j + 1, j + 1) for j in range(n - 1) if keep(p[j], p[j + 1])]
    k.mesh([(x, y, a[1]) for x, y in p] + [(x, y, b[1]) for x, y in q], faces, fin, col)


def build(k, x, side):
    with (k.rightward(x) if side > 0 else k.leftward(x)), k.at(-side * W / 2, 0, 0):
        frame(k)
        sill(k)
        leaves(k)


def frame(k):
    with k.whole():
        for a, b, col in zip(STEP, STEP[1:], TONE):
            if col:
                sweep(k, a, b, 'coat', col)
    glows = lambda p, q: min(p[1], q[1]) > .18
    a, b = STEP[10], STEP[11]
    sweep(k, a, b, 'dark', DEEP, lambda p, q: not glows(p, q))
    with k.lit('Hall.lamps'):
        sweep(k, a, b, 'lamp', tuple(v * .7 for v in NEUTRAL), glows)
        hw, top, ct, cb = corner(a[0])
        line = [(-hw, .24), (-hw, top - ct), (-hw + ct, top), (hw - ct, top), (hw, top - ct), (hw, .24)]
        for p, q in zip(line, line[1:]):
            p, q = np.array(p), np.array(q)
            long = float(np.linalg.norm(q - p)); way = (q - p) / long
            with k.frame((*((p + q) / 2), (a[1] + b[1]) / 2), (*way, 0), (0, 0, 1)):
                k.lamp((0, 0, .004), (0, -.80, 1), NEUTRAL, (4.6 if p[1] + q[1] > 2 * top - 1.1 * ct else 2.7) * long, long - .05, .022, 165)
    with k.whole():
        for a, b, col in zip(LAST, LAST[1:], (NEXT, NEXT, NEXT, HIDE, CAST, HIDE)):
            sweep(k, a, b, 'coat', col)
    sweep(k, (.230, -.386), (.244, -.390), 'seal', RUBBER)


def sill(k):
    """A plate to step on, a ramp, the groove with the rail the leaves run on."""
    tread = [v for z in np.arange(.082, -.070, -.019) for v in ((.0040, z), (.0066, z - .0016), (.0066, z - .0050), (.0040, z - .0066))]
    sec = [(-.02, .106), (.0025, .104), (.0040, .102), *tread, (.0040, -.088), (.0300, -.176), (.0300, -.250), (.0060, -.253), (.0060, -.287), (.0300, -.290), (.0300, -.322), (.0240, -.328), (.0240, -.420), (-.02, -.420)]
    k.section(sec, -W / 2 - .03, W / 2 + .03, 'dark', CAST, caps=False)
    k.slab((-.80, .004, -.277), (.80, .019, -.263), 'dark', WORN, .003)


# ---------------------------------------------------------------- leaves

def inset(poly, by):
    """Move every edge of an outline inwards by its own amount; edge i runs from point i to the next."""
    n, out = len(poly), []
    P = [np.array(p, float) for p in poly]
    for i in range(n):
        a, b = P[i] - P[i - 1], P[(i + 1) % n] - P[i]
        a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
        na, nb = np.array([-a[1], a[0]]), np.array([-b[1], b[0]])
        da, db = by[i - 1], by[i]
        turn = a[0] * b[1] - a[1] * b[0]
        if abs(turn) < 1e-6:
            out.append(tuple(P[i] + na * da))
        else:
            out.append(tuple(P[i] + (da * b - db * a) / turn))
    return out


def solid(k, poly, rings, fin, cols, face, fold=None):
    """A thick plate: `rings` are (inset, z) from its foot to its face, `cols` those of the strips between them.
    `fold` = (x, slope): beyond x it leans out."""
    n = len(poly)
    lift = lambda x, z: max(0.0, (x - fold[0]) * fold[1]) if fold and z > rings[0][1] + 1e-9 else 0.0
    if fold:                                                  # two more points where the fold crosses the outline
        new = []
        for (x0, y0), (x1, y1) in zip(poly, [*poly[1:], poly[0]]):
            new.append((x0, y0, False))
            if (x0 - fold[0]) * (x1 - fold[0]) < 0:
                t = (fold[0] - x0) / (x1 - x0)
                new.append((fold[0], y0 + (y1 - y0) * t, True))
        ends = [i for i, v in enumerate(new) if v[2]]
        poly, n = [v[:2] for v in new], len(new)
    shapes = [inset(poly, [d] * n) if d else list(poly) for d, _ in rings]
    with k.whole():
        for (p, (_, za)), (q, (_, zb)), col in zip(zip(shapes, rings), zip(shapes[1:], rings[1:]), cols):
            pts = [(x, y, za + lift(x, za)) for x, y in p] + [(x, y, zb + lift(x, zb)) for x, y in q]
            k.mesh(pts, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], fin, col)
        top, z = shapes[-1], rings[-1][1]
        halves = [list(range(n))] if not fold else [list(range(ends[0], ends[1] + 1)), [*range(ends[1], n), *range(0, ends[0] + 1)]]
        for half in halves:
            faces = []
            for a, b, c in tessellate_polygon([[Vector((*top[i], 0)) for i in half]]):
                a, b, c = half[a], half[b], half[c]
                area = (top[b][0] - top[a][0]) * (top[c][1] - top[a][1]) - (top[b][1] - top[a][1]) * (top[c][0] - top[a][0])
                if abs(area) > 1e-9:
                    faces.append((a, b, c) if area > 0 else (a, c, b))
            k.mesh([(x, y, z + lift(x, z)) for x, y in top], faces, fin, face)


def leaves(k):
    hw, top, ct, cb = corner(DOOR)
    y0, (j0, j1, j) = .044, JOG
    seam = [(j, y0), (j, j0), (-j, j1), (-j, top)]
    by = lambda kinds, **d: [d[c] for c in kinds]
    # o: along the frame, b: along the sill, s: the seam, c: the gap at the height of the handrail
    left = [(-hw + cb - y0, y0), *seam, (-hw + ct, top), (-hw, top - ct), (-hw, cb)], 'bsssoooo'
    right = [(j, y0), (hw - cb + y0, y0), (hw, cb), (hw, top - ct), (hw - ct, top), (-j, top), (-j, j1), (j, j0)], 'boooosss'
    low, high = sum(BAR) / 2 - .002, sum(BAR) / 2 + .002       # (they meet behind the bar)
    plates = [
        ([(-hw + cb - y0, y0), (j, y0), (j, low), (-hw, low), (-hw, cb)], 'bscoo', 1, LOWER),
        ([(-hw, high), (j, high), (j, j0), (-j, j1), (-j, top), (-hw + ct, top), (-hw, top - ct)], 'csssooo', 1, PAINT),
        ([(j, y0), (hw - cb + y0, y0), (hw, cb), (hw, low), (j, low)], 'boocs', -1, LOWER),
        ([(j, high), (hw, high), (hw, top - ct), (hw - ct, top), (-j, top), (-j, j1), (j, j0)], 'cooosss', -1, PAINT),
    ]
    for poly, kinds in (left, right):
        base = inset(poly, by(kinds, o=0, b=0, s=GAP))
        k.new()
        k.sheet(base, BASE, 'dark', DEEP); k.band(base, base, BASE - .080, BASE, 'dark', DEEP)
        slab = inset(poly, by(kinds, o=.020, b=.014, s=GAP))
        with k.along('y'):
            solid(k, slab, [(0, BASE), (0, SLAB - .010), (.0085, SLAB - .0018), (.0120, SLAB)], 'coat', (HIDE, SLABS, WORN), SLABS)
    for poly, kinds, s, col in plates:
        o = inset(poly, by(kinds, o=.044, b=.022, s=.0115, c=0))
        rings = [(0, SLAB - .002), (0, PLATE - .0030), (.0021, PLATE - .0008), *((d, PLATE) for d in (.0034, .018, .042, .080))]      # (rows along the rim, where the light falls off)
        cols = (tuple(v * .62 for v in col), tuple(v * 1.10 for v in col), *[col] * 4)
        k.new()
        with k.along('y'), (k.at(mirror='x') if s < 0 else nullcontext()):
            solid(k, o if s > 0 else [(-x, y) for x, y in reversed(o)], rings, 'coat', cols, col, (-.40, .050))
    # the gap: dark below, two lips of rubber that meet in it
    k.sheet(rect(-.20, y0 - .01, .20, top + .01), BASE - .078, 'void', INK)
    for s in (-1, 1):
        k.rope([(x + s * .0034, y, SLAB - .012) for x, y in seam], .0034, 'seal', tuple(v * 1.6 for v in RUBBER), 8)
    # the bar: out of the frame on either side, and the two halves meet at the seam
    y, face = sum(BAR) / 2, PLATE + .026
    for s in (-1, 1):
        at = lambda d: s * (W / 2 - d)
        k.slab((at(.215), BAR[0], SLAB - .004), (j + s * (GAP + .002), BAR[1], face), 'coat', LOCK, .0045, 3)
        k.slab((at(.212), BAR[0] - .030, BASE), (at(.276), BAR[1] + .030, face + .010), 'coat', HIDE, .006, 3)
        for x in (at(.330), at(.395)):
            k.screw(x, y, face, .0095, WORN)
    # what state it is in: one fine line on the bar, beside the seam
    k.plate(rounded(j + .050, y - .0075, j + .194, y + .0075, .0074, 6), face + .0010, .0030, 'dark', DEEP, .0006)
    k.sheet(rounded(j + .060, y - .0014, j + .184, y + .0014, .0013, 3), face + .0010 + ON, 'signal', tuple(v * .55 for v in ICE))
    # what it is rated for, on a plate by the sill; and the four bolts a leaf's upper plate is drawn down with
    with k.at(.690, .300, PLATE + .0004):
        k.plate(rounded(-.046, -.029, .046, .029, .004, 4), .0012, .0012, 'dark', WORN, .0004)
        for row, text in enumerate(('H3 / 2189', '120 kPa  DN 2000', '2 x 1640 kg')):
            k.text(text, .0098, 'print', DEEP, font='light', x=-.038, y=.0125 - .0165 * row, z=.0012 + ON)
    for s in (-1, 1):
        for y in (1.150, 1.620):
            k.screw(s * (W / 2 - DOOR - .096), y, PLATE, .0085, WORN)
    k.text('H3', .092, 'print', (.470, .458, .425), font='light', x=-.800, y=1.085, z=PLATE + ON)
