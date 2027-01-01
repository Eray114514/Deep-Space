"""Mouths and doors with cut upper corners, for the walls at the ends of the stores and of
the flight deck: a casting swept round the opening, its lamps out of sight behind the lip,
and a pair of slabs that lean out towards the seam between them.

Drawn from the front: X right, Y up, Z towards the eye.
"""
from forge import *

CAST, EDGE, DEEP = (.118, .123, .129), (.205, .212, .219), (.030, .032, .034)
LEAF_UP, LEAF_LOW = (.285, .292, .298), (.240, .247, .253)


def eight(shape, d=0.0):
    """The opening from the floor on the left, up, over and down again, `d` larger."""
    a, h, c = shape
    a, h, c = a + d, h + d, c + d * .586
    return [(-a, 0), (-a, h - c), (-a + c, h), (a - c, h), (a, h - c), (a, 0)]


def bar(k, x0, x1, y0, y1, z0, z1, fin, col, r):
    k.cbox((x0, y0, z0), (x1, y1, z1), fin, col, r)


def sweep(k, shape, rows, fin, cols):
    """A section (d, z) carried round an opening; no colour, no strip."""
    for (d0, z0), (d1, z1), col in zip(rows, rows[1:], cols):
        if col is None:
            continue
        p, q = eight(shape, d0), eight(shape, d1)
        k.mesh([(x, y, z0) for x, y in p] + [(x, y, z1) for x, y in q], [(j, 6 + j, 7 + j, j + 1) for j in range(5)], fin, col)


def lamps(k, shape, d, z, aim, colour, power, size=.05, only=range(5)):
    """A line of light along that outline. aim: (along Z, inwards)."""
    p = eight(shape, d)
    for j in only:
        p0, p1 = np.array(p[j]), np.array(p[j + 1])
        long = float(np.linalg.norm(p1 - p0)); way = (p1 - p0) / long
        with k.frame((*((p0 + p1) / 2), z), (*way, 0), (0, 0, 1)):
            k.light('area', (0, 0, 0), (0, aim[0], aim[1]), colour, power * long, size=long - .1, size_y=size, spread=math.radians(160))


def lock(k, shape, seam, label, state, f=1.0, glow=.32, watts=11, ground=CAST):
    """A door that is shut. `f` scales the casting, `state` is the colour of the line in its bar."""
    rows = [(.92, -.1 / f), (.92, .34), (.88, .38), (.52, .38), (.49, .36), (.49, .29), (.455, .29), (.455, .36), (.43, .38), (.06, -.30), (.02, -.34), (0, -.38), (0, -.50), (.02, -.53), (.15, -.54), (.15, -.64), (.15, -.80)]
    rows = [(d * f, z * f) for d, z in rows]
    sweep(k, shape, rows, 'graphite', [ground, EDGE, IRON, EDGE, DEEP, DEEP, DEEP, EDGE, ground, EDGE, EDGE, ground, EDGE, DEEP, None, DEEP])
    sweep(k, shape, [rows[14], rows[15]], 'lamp', [tuple(c * glow for c in DAY)])
    lamps(k, shape, .12 * f, -.585 * f, (-.45, .9), DAY, watts, .04 * f)
    a, h, c = shape
    back = -.82 * f
    k.sheet(eight(shape, .2 * f)[::-1], back - .12, 'graphite', IRON)
    for up in (True, False):
        y0, y1 = (seam + .05, h - .02) if up else (.03, seam - .05)
        slab(k, a - .03, h - .02, c, y0, y1, seam + .40 * (h - seam) if up else seam * .52, back, LEAF_UP if up else LEAF_LOW, up, .12 * f)
    # the bar at the seam
    bar(k, -a - .1, a + .1, seam - .045 * f, seam + .045 * f, back - .1, back + .135 * f, 'graphite', GRAPHITE, .012)
    k.sheet(rounded(-.30 * f, seam - .008 * f, .30 * f, seam + .008 * f, .007 * f, 3), back + .1365 * f, 'signal', tuple(v * .55 for v in state))
    k.text(label, .46 * f, 'print', (.100, .106, .112), font='light', align='l', x=-a + .30 * f, y=seam + .30 * f, z=back + .085 * f)


def slab(k, a, h, c, y0, y1, fold, z, col, up, lean=.12):
    """A leaf: flat, and from its fold on leaning forward to the seam."""
    b = .012
    near, far = (y0, y1) if up else (y1, y0)
    rows = [(near, a, z + lean), (fold, a, z)] + ([(h - c, a, z), (far, a - c, z)] if up else [(far, a, z)])
    fine = []
    for (p, p1, p2), (q, q1, q2) in zip(rows, rows[1:]):
        n = max(1, math.ceil(abs(q - p) / .30))
        fine += [(p + (q - p) * i / n, p1 + (q1 - p1) * i / n, p2 + (q2 - p2) * i / n) for i in range(n)]
    fine.append(rows[-1])
    cols = lambda w: [-w, -w + .12, -w + .35, *np.linspace(-w + .8, w - .8, 4), w - .35, w - .12, w]
    flip = (lambda f: f) if up else (lambda f: f[::-1])
    m, n = len(cols(1)), len(fine)
    k.mesh([(x, y, d) for y, w, d in fine for x in cols(w)], [flip((j * m + i, j * m + i + 1, (j + 1) * m + i + 1, (j + 1) * m + i)) for j in range(n - 1) for i in range(m - 1)], 'shell', col)
    e = near + (-b if up else b)
    k.mesh([(-a, near, z + lean), (a, near, z + lean), (a, e, z + lean - b), (-a, e, z + lean - b), (a, e, z - .1), (-a, e, z - .1)], [flip((3, 2, 1, 0)), flip((5, 4, 2, 3))], 'shell', tuple(v * 1.1 for v in col))
