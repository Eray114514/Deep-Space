"""The lift's door in the ring, a smaller kin of the pressure door at the end of the
corridor (bulkhead.py): one casting in the wall, a splay that goes in to the leaves, a
line of light behind its lip that grazes them. The leaves part up and down. They meet at
the height of the handrail, so that the line along the walls goes on across the door, and
it opens along that line. No sign over it, no panes, no handles: a shop has those.

Drawn as someone sees it who faces the door: X to the right, Y up, Z towards him,
nought at the wall line (k.behind). `d` is how far something lies outside the opening.
"""
from contextlib import nullcontext

from fittings import COOL_WHITE, IRON_, NEUTRAL, ON
from joinery import *

A, HEAD = DOOR_HALF, DOOR_HEAD
BACK, FACE = LANDING                       # back and front of the leaves
CAST = (.118, .116, .111)                  # the paint of the pressure door
WORN = (.190, .187, .178)
DEEP = (.036, .036, .036)
SLAB = (.110, .108, .103)
PAINT, LOWER = (.176, .172, .163), (.150, .147, .139)
OUT = .262                                 # the casting reaches this far
LAMP = .034                                # where the light hides
SECTION = [(OUT, -.05), (OUT, .046), (OUT - .0035, .0545), (OUT - .010, .058), (.152, .058), (.1455, .0555), (.1420, .0490), (.1420, .0380), (.1360, .0380), (.1360, .0440), (.1310, .0480),
           (.0200, -.0300), (.0125, -.0345), (.0035, -.0380), (0, -.0430), (0, -.0600), (.0030, -.0640), (LAMP, -.0655), (LAMP, -.0880), (LAMP, FACE + .002)]
TONES = [CAST, WORN, WORN, CAST, WORN, CAST, DEEP, DEEP, DEEP, WORN, CAST, WORN, CAST, WORN, CAST, DEEP, DEEP, None, DEEP]


def mouth(d, foot=0.0):
    """The opening from the floor on the left, up, over and down again."""
    a, h, c = A + d, HEAD + d, DOOR_CUT + d * .586
    return [(-a, foot), (-a, h - c), (-a + c, h), (a - c, h), (a, h - c), (a, foot)]


def sweep(k, a, b, fin, col):
    p, q = mouth(a[0]), mouth(b[0])
    k.mesh([(x, y, a[1]) for x, y in p] + [(x, y, b[1]) for x, y in q], [(j, 6 + j, 7 + j, j + 1) for j in range(5)], fin, col)


def build(k):
    k.group = 'Hall'
    with k.behind(0):
        portal(k)
        route(k)
    sill(k, -.016, FACE, BACK, SILL_GAP[1])
    works(k)
    leaves(k, 'Landing', FACE, BACK, 1)


def portal(k, lens='Hall.lamps', colour=NEUTRAL):
    with k.whole():
        for a, b, col in zip(SECTION, SECTION[1:], TONES):
            if col:
                sweep(k, a, b, 'coat', col)
    a, b = SECTION[17], SECTION[18]
    with k.lit(lens):
        sweep(k, a, b, 'lamp', tuple(v * .27 for v in colour))
        p = mouth(LAMP, .05)
        for (x0, y0), (x1, y1) in zip(p, p[1:]):
            p0, p1 = np.array([x0, y0]), np.array([x1, y1])
            long = float(np.linalg.norm(p1 - p0)); way = (p1 - p0) / long
            with k.frame((*((p0 + p1) / 2), (a[1] + b[1]) / 2), (*way, 0), (0, 0, 1)):
                k.lamp((0, 0, .003), (0, -.55, 1), colour, .62 * long, long - .04, .016, 165)
    # where the casting is bolted down, in the step
    for s in (-1, 1):
        for y in (.16, 1.86):
            k.screw(s * (A + .205), y, .058, .0085, WORN)
    for x in (-.30, .30):
        k.screw(x, HEAD + .205, .058, .0085, WORN)


def strip(k, x0, y0, x1, y1, z, slot_, gain=1.0):
    """A picture that stands upright although its place on the page lies on its side: its top is at the left there."""
    u0, v0, u1, v1 = slot_
    k.new()
    k.mesh([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [(0, 1, 2, 3)], 'screen', (gain * .5, 0, 0), uv=[(u1, v1), (u1, v0), (u0, v0), (u0, v1)])


def route(k):
    """Let into the casting on the right: where the car is on its way, and a place to put one's hand."""
    x, w = A + .207, .0355
    y0, y1 = 1.085, 1.085 + 2 * w * 640 / 144
    z = .058
    o = rounded(x - w - .005, y0 - .005, x + w + .005, y1 + .005, .008, 5)
    k.sheet(offset(o, -.0022), z + .0004, 'dark', INK)
    k.plate(o, z + .0026, .0024, 'gloss', INK, .0012)
    strip(k, x - w, y0, x + w, y1, z + .0026 + ON, page('line'), .95)
    k.anchor('landing.call', at=(x, y0 + .05, z + .004))
    k.anchor('plate.lift', at=(x, y1 - .05, z + .0045), size=[2 * w, .1])


def sill(k, front, near, far, end):
    """Steel plates from `front` to `end` (w, either way round), and between them the slot into which the lower
    leaf goes; its upper edge then closes it."""
    t = math.copysign(.0035, end - front)
    for a, b in ((front, near - t), (far + t, end)):
        a, b = max(a, b), min(a, b)
        with k.level(0):
            k.plate(rect(-A - .10, b, A + .10, a), .0012, .020, 'alloy', GUN, .0012, steps=1)
            n = max(1, int((a - b - .012) / .016))
            for i in range(n):
                w = b + (a - b) * (i + .5) / n
                k.box((-A - .02, w - .0022, .0012), (A + .02, w + .0022, .0012 + ON), 'dark', INK, only=['+z'])
    for w in (near - t, far + t):
        with (k.behind if w == max(near - t, far + t) else k.ahead)(w):
            k.sheet(rect(-A - .1, -.30, A + .1, 0), 0, 'dark', DEEP)


def works(k):
    """What the gap to the car shows: the pit is dark, and over the head are the guides the leaves go up in."""
    g0, g1 = SILL_GAP
    k.box((-A - .1, -.60, -g1), (A + .1, -.02, -g1 + .001), 'dark', GRAPHITE, only=['+z'])
    k.quad((-1.4, -.60, .165), (1.4, -.60, .165), (1.4, -.60, .24), (-1.4, -.60, .24), 'void', INK)
    for s in (-1, 1):
        k.box((s * (A + .040), 0, -BACK + .004), (s * (A + .055), HEAD + .30, -BACK + .034), 'steel', GUN, only=['-x' if s > 0 else '+x', '-z', '+z'])
    k.box((-1.4, HEAD + .30, .164), (1.4, HEAD + .302, .214), 'void', INK, only=['-y'])


def leaves(k, name, face, back, out):
    """The upper leaf and the lower one. `out`: 1 if they are looked at along -w, from the ring; -1 from inside the car.
    The plate on each leans out towards the seam: that fold takes the light. No name: they never move."""
    wide = A + .020 if out > 0 else A + .012
    lean, flat, lip = .030, .50, .034              # depth of the fold, how far from the seam it ends, half the channel at the seam
    frame, hidden = (k.behind, k.ahead) if out > 0 else (k.ahead, k.behind)
    near, far = (face, back) if out > 0 else (back, face)
    for node, lo, hi in (('Up', SEAM + .0026, HEAD + .024), ('Low', .0045, SEAM - .0026)):
        up = node == 'Up'
        with k.into(name + node) if name else nullcontext():
            edge = mouth(-.026, 0) if up else None
            with frame(near):
                z = -lean - .008
                k.sheet(rect(-wide, lo, wide, hi), z, 'coat', SLAB)
                # the plate
                a = A - .026
                s0, s1 = (SEAM + lip, hi) if up else (lo + .022, SEAM - lip)
                fold = SEAM + flat if up else SEAM - flat
                if up:
                    h, c = HEAD - .026, DOOR_CUT - .026 * .586
                    lines = [(s0, a, 0.0), (fold, a, -lean), (h - c, a, -lean), (h, a - c, -lean)]
                else:
                    lines = [(s1, a, 0.0), (fold, a, -lean), (s0, a, -lean)]
                plate(k, lines, z, PAINT if up else LOWER, up)
                # the channel at the seam, and this leaf's half of the bar that lies in it
                c0, c1 = (SEAM + .0026, SEAM + lip) if up else (SEAM - lip, SEAM - .0026)
                k.sheet(rect(-wide, c0, wide, c1), -.0175, 'dark', DEEP)
                b0, b1 = (SEAM + .0026, SEAM + .0215) if up else (SEAM - .0215, SEAM - .0026)
                with k.along('x'):
                    k.slab((-wide, b0, -.019), (wide, b1, -.0015), 'coat', (.070, .069, .067), .0035, 3)
                if up:
                    if out > 0:
                        k.text('L1', .092, 'print', (.078, .076, .071), font='light', align='l', x=-.560, y=SEAM + .085, z=-.0055 + ON)
                        k.text('RING  -  A01', .026, 'print', (.100, .098, .091), font='light', align='l', x=-.424, y=SEAM + .086, z=-.0055 + ON, spacing=1.08)
                    for s in (-1, 1):
                        k.screw(s * (A - .085), 1.60, -lean, .0085, WORN)
                else:
                    # whether it runs: a fine line on the bar, under the gap
                    k.sheet(rounded(-.070, SEAM - .0135, .070, SEAM - .0107, .0013, 3), -.0015 + ON, 'signal', tuple(v * .6 for v in ICE))
            if not name:                            # (nobody gets behind it)
                continue
            with hidden(far):
                k.sheet(rect(-wide, lo, wide, hi), 0, 'dark', SLATE)
                for x in (-.42, 0, .42):
                    k.box((x - .035, lo + .05, 0), (x + .035, hi - .05, .0), 'dark', IRON_, only=['+z'])
            # its edges: the lower leaf's upper one is the floor one steps on when it is open
            z0, z1 = sorted((-near + out * .0185, -far))
            k.box((-wide, lo, z0), (wide, hi, z1), 'alloy', GUN, only=['+y', '-y', '+x', '-x'])
            if up:
                k.box((-wide, lo - .0016, -(near + far) / 2 - .012), (wide, lo, -(near + far) / 2 + .012), 'seal', RUBBER, only=['-y', '+z', '-z'])


def plate(k, lines, foot, col, up):
    """Rows (y, half breadth, z) from the seam outwards, with a narrow rim all round; rows are close where light falls off."""
    b = .0024
    rows = []
    for (y0, a0, z0), (y1, a1, z1) in zip(lines, lines[1:]):
        n = max(1, math.ceil(abs(y1 - y0) / .16))
        rows += [(y0 + (y1 - y0) * i / n, a0 + (a1 - a0) * i / n, z0 + (z1 - z0) * i / n) for i in range(n)]
    rows.append(lines[-1])
    s = 1 if up else -1
    first, last = rows[0], rows[-1]
    rows = [first, (first[0] + s * .012, first[1], first[2] - .012 * .06)] + rows[1:-1] + [(last[0] - s * .012, last[1] + (.012 if up else 0), last[2]), last]
    cols = lambda a: [-a, -a + .012, -a + .05, -a + .12, *np.linspace(-a + .30, a - .30, 4), a - .12, a - .05, a - .012, a]
    pts, rim = [], []
    for y, a, z in rows:
        pts += [(x, y, z) for x in cols(a)]
    m, n = len(cols(1)), len(rows)
    faces = [(j * m + i, j * m + i + 1, (j + 1) * m + i + 1, (j + 1) * m + i) for j in range(n - 1) for i in range(m - 1)]
    flip = (lambda f: f) if up else (lambda f: f[::-1])
    with k.whole(), k.along('y'):
        k.mesh(pts, [flip(f) for f in faces], 'coat', col)
        loop = [i for i in range(m)] + [j * m + m - 1 for j in range(1, n)] + [(n - 1) * m + i for i in range(m - 2, -1, -1)] + [j * m for j in range(n - 2, 0, -1)]
        edge = [pts[i] for i in loop]
        cx, cy = 0, sum(p[1] for p in edge) / len(edge)
        grow = lambda p, d: (p[0] + d * (1 if p[0] > 0 else -1) * (abs(abs(p[0]) - dict((round(r[0], 6), r[1]) for r in rows)[round(p[1], 6)]) < 1e-6), p[1] + d * (-s if abs(p[1] - first[0]) < 1e-9 else s if abs(p[1] - last[0]) < 1e-9 else 0))
        r1 = [(*grow(p, b), p[2] - b) for p in edge]
        r2 = [(q[0], q[1], foot) for q in r1]
        q = len(edge)
        k.mesh(edge + r1, [flip((q + i, q + (i + 1) % q, (i + 1) % q, i)) for i in range(q)], 'coat', tuple(v * 1.10 for v in col))
        k.mesh(r1 + r2, [flip((q + i, q + (i + 1) % q, (i + 1) % q, i)) for i in range(q)], 'coat', tuple(v * .55 for v in col))
