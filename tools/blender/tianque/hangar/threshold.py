"""The wall round the outer door, and the inner armour of its two leaves.

Local frame `front`: X to the right for someone who looks at the door from
the hall (berth -x), Y up from the floor, Z into the hall (berth -z). The
leaves run between Z = .56 and 3.6 and slide into the slot behind the lip."""
from deckplan import *

HALF_W, HIGH, CORNER = 48.0, 44.0, 6.0
LIP = 4.0                        # hall side of the slot the leaves run in
FACE = -FRONT_FACE


@contextmanager
def front(k):
    with k.frame((0, FLOOR, 0), (-1, 0, 0), (0, 1, 0)):
        yield


def aperture(grow=0.0):
    """Outline from the floor on the right over the top to the floor on the
    left. The lower corners are cut in the hull outside, under the floor."""
    a, h, c = HALF_W + grow, HIGH + grow, CORNER + grow * .586
    return [(a, 0), (a, h - c), (a - c, h), (-a + c, h), (-a, h - c), (-a, 0)]


def sweep(k, rows, fins, cols):
    """Rows of (grow, Z) from the outside over the inner face to the hall."""
    for (a, b), f, c in zip(zip(rows, rows[1:]), fins, cols):
        lo, hi = ([(x, y, r[1]) for x, y in aperture(r[0])] for r in (a, b))
        n = len(lo)
        k.mesh(lo + hi, [(j, n + j, n + j + 1, j + 1) for j in range(n - 1)], f, c)


def build(k):
    with front(k):
        reveal(k)
        wall(k)
        sill(k)
    for side in (1, -1):
        with k.into('LeafL' if side > 0 else 'LeafR'):
            with front(k):
                with k.at(mirror=None if side > 0 else 'x'):
                    leaf(k, side)


def reveal(k):
    lamp = tuple(c * .55 for c in COOL)
    rows = [(9, LIP), (.06, LIP), (0, LIP + .06), (0, 5.9), (.05, 5.95), (.5, 5.95), (.5, 6.45), (.05, 6.45), (0, 6.5), (0, 7.4), (2.1, FACE + 1.4), (2.5, FACE + 1.4), (2.5, FACE)]
    sweep(k, rows, ['graphite'] * 5 + ['lamp'] + ['graphite'] * 7,
          [INK, IRON_PALE, IRON, IRON_PALE, IRON_PALE, lamp, IRON_PALE, IRON_PALE, IRON, IRON_PALE, IRON, IRON])
    # light of the groove (its walls are pale: seen askew they glow, where a
    # sliver of the lamp alone would glitter)
    p = aperture(.42)
    for a, b in zip(p, p[1:]):
        m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        L = math.dist(a, b)
        n = np.array([-(b[1] - a[1]), b[0] - a[0]]) / L
        k.lights.append(dict(kind='area', pos=k.world((m[0], m[1], 6.2)), aim=k.world_dir((n[0], n[1], 0)), colour=COOL, power=L * 34, size=L * .98, size_y=.4,
                             spread=math.radians(170), group='main', blend=.3, across=k.world_dir((b[0] - a[0], b[1] - a[1], 0))))
    # armour of the splay: separate castings with open joints
    for (a, b), cuts in zip(zip(range(5), range(1, 6)), (4, 1, 9, 1, 4)):
        lo, hi = aperture(0), aperture(2.1)
        for j in range(1, cuts):
            t = j / cuts
            q = [np.array((*(np.array(r[a]) * (1 - t) + np.array(r[b]) * t), z)) for r, z in ((lo, 7.4), (hi, FACE + 1.4))]
            d = np.array((lo[b][0] - lo[a][0], lo[b][1] - lo[a][1], 0)) / math.dist(lo[a], lo[b]) * .05
            inward = np.array((-d[1], d[0], 0)) * .2
            k.face([q[0] - d + inward, q[0] + d + inward, q[1] + d + inward, q[1] - d + inward], k_inward(d), 'graphite', INK)


def k_inward(d):
    return (-d[1], d[0], .6)


def wall(k):
    """The bulkhead round the door: thick dark castings from the opening to the
    lining of the hall."""
    z = FACE
    p = aperture(2.5)
    shell = lambda y: SHELL[1][0] + (SHELL[2][0] - SHELL[1][0]) * (y - SHELL[1][1]) / (SHELL[2][1] - SHELL[1][1])
    (x0, h0), (x1, h1) = p[1], p[2]
    top, y1, y2 = SHELL[2][1] + .4, SHELL[1][1], 26.6
    k.sheet([(66.9, 0), (66.9, 57.9), (-66.9, 57.9), (-66.9, 0), *p[::-1]], z + .06, 'graphite', INK)
    for s in (None, 'x'):
        with k.at(mirror=s):
            cells = [[(x0, 0), (62.4, 0), (62.4, y1), (x0, y1)],
                     [(x0, y1), (62.4, y1), (shell(y2) + .4, y2), (x0, y2)],
                     [(x0, y2), (shell(y2) + .4, y2), (shell(h0) + .4, h0), (x0, h0)],
                     [(x0, h0), (shell(h0) + .4, h0), (shell(top) + .4, top), (x1, h1)],
                     [(x1, h1), (shell(top) + .4, top), (21, top), (21, h1)],
                     [(21, h1), (21, top), (0, top), (0, h1)]]
            for i, c in enumerate(cells):
                k.plate(offset(c, .05), z + .9, .9, 'graphite', IRON_PALE if i == 3 else IRON, .12)
            # state of the door, and the way through the wall for its crew
            k.pocket(cut(51.4, 2.6, 52.0, 12.4, .12), z + .9, .14, 'graphite', INK)
            for j in range(4):
                k.sheet(rect(51.55, 2.85 + 2.35 * j, 51.85, 4.8 + 2.35 * j), z + .84, 'signal', AMBER)
            k.plate(cut(54.6, .1, 60.6, 9.0, .8, '0011'), z + 1.02, .12, 'graphite', IRON_PALE, .05)
            hole = cut(56.6, .04, 58.4, 2.6, .25, '0011')
            k.plate(cut(56.1, .02, 58.9, 3.2, .4, '0011'), z + 1.12, .1, 'graphite', IRON, .04, [hole])
            k.sheet(hole, z + 1.03, 'shell', PANEL)
            k.channel_light(56.6, 2.8, 58.4, 2.9, z + 1.122, WARM, 24, depth=.03, gain=.7)
    # floods in the head of the ring look down over the leaves, past their own housings
    for i in range(4):
        x = -30 + 20 * i
        k.plate(cut(x - 5.2, HIGH + 3.4, x + 5.2, HIGH + 6.0, .5), z + 1.5, .7, 'graphite', IRON_PALE, .08)
        k.channel_light(x - 4.6, HIGH + 4.2, x + 4.6, HIGH + 5.2, z + 1.501, DAY, None, depth=.1, gain=.5)
        k.light('area', (x, HIGH + 3.6, z + 2.6), (0, -.94, -.34), DAY, 3800, size=9, size_y=1.0, spread=math.radians(100))


def sill(k):
    """Threshold: two slots for the rails of the leaves in a tread plate."""
    with k.frame((0, 0, 0), (1, 0, 0), (0, 0, -1)):
        # Y = -Z
        a = 66.9
        k.sheet(rect(-a, -FACE, a, -1.0), 0, 'tread', DARK_ALLOY)
        for z in (1.25, 2.95):
            k.sheet(rect(-a, -z - .16, a, -z + .16), .001, 'graphite', INK)
            for e in (-.19, .19):
                k.sheet(rect(-a, -z + e - .03, a, -z + e + .03), .004, 'steel', STEEL)
        k.sheet(rect(-a, -FACE - .06, a, -FACE + .06), .004, 'steel', ALLOY)


ARMOUR = (.170, .178, .187)


def leaf(k, side):
    """One leaf, seen from the hall. X runs from the seam (0) outwards. Four
    castings on a dark body: the member at the seam, whose teeth reach into the
    other leaf, a beam along the foot and one along the head, and the one great
    plate between them. The locks lie in the joints."""
    z0, z1, edge = .56, 3.3, 47.7
    reach, slant = 1.7, 2.4
    teeth = [(0, 1), (9.4, 1), (9.4 + slant, -1), (22.0, -1), (22.0 + slant, 1), (34.4, 1), (34.4 + slant, -1), (45, -1)]
    seam = [(-reach * t * side, y) for y, t in teeth]
    line = lambda y0, y1, d: [(x + d, y) for x, y in _between(seam, y0, y1)]
    k.plate([(49.8, -1), (49.8, 45), (seam[-1][0], 45), *line(0, 45, 0)[::-1][1:], (seam[0][0], -1)], z1 - .8, z1 - .8 - z0, 'graphite', IRON, .05)
    # the member at the seam
    k.plate([(8.6, -.4), (8.6, 44.6), *[(x, y if 0 < y < 44.6 else (44.6 if y else -.4)) for x, y in line(0, 44.6, .06)[::-1]]], z1 + .45, 1.25, 'graphite', IRON_PALE, .22)
    for y in (4.6, 16.4, 28.6, 40.4):
        # hooks: a block on this leaf, its keeper on the other
        k.plate(cut(3.2, y - 1.3, 7.4, y + 1.3, .5), z1 + .75, .3, 'graphite', IRON, .08)
        k.plate(cut(3.8, y - .55, 6.8, y + .55, .2), z1 + .84, .09, 'steel', DARK_ALLOY, .03)
        k.sheet(rect(2.5, y - .5, 2.72, y + .5), z1 + .455, 'signal', AMBER)
    # beams
    k.plate(cut(9.5, -.4, edge, 6.2, 1.6, '0001'), z1 + .25, 1.05, 'graphite', IRON_PALE, .2)
    k.plate(cut(9.5, 38.0, edge, 44.6, 1.6, '1000'), z1 + .25, 1.05, 'graphite', IRON_PALE, .2)
    # the great plate, in two castings with a leaning joint
    o = cut(9.5, 7.4, edge, 36.8, 3.2, '1001')
    p, q = (31.4, 7.4), (25.4, 36.8)
    for side_of in (left_of(p, q, .16), left_of(q, p, .16)):
        c = clip(o, side_of)
        k.plate(c, z1, .8, 'shell', ARMOUR, .24, edge=('graphite', IRON))
        for x, y in offset(c, 1.5):
            k.plate(circle(x, y, .42, 20), z1 + .05, .05, 'graphite', IRON, .03)
            k.cyl((x, y, z1 + .05), (x, y, z1 + .11), .2, 'steel', DARK_ALLOY, n=6, caps=(False, True))
    # drive rods in the joints over and under it
    for y in (6.8, 37.4):
        k.bar(9.0, edge, y - .2, y + .2, z1 - .8, z1 - .3, 'steel', DARK_ALLOY, .05)
        for x in (12.0, 21.0, 30.0, 39.0, 46.0):
            k.bar(x - .8, x + .8, y - .5, y + .5, z1 - .8, z1 - .14, 'graphite', IRON_PALE, .06)
    with k.at(z=z1):
        k.text('A01', 1.5, 'print', WHITE, font='latin', align='l', x=13.4, y=10.2)
        k.text('LEFT LEAF' if side > 0 else 'RIGHT LEAF', .5, 'print', WHITE, font='light', align='l', x=17.4, y=10.22, spacing=1.1)


def _between(line, y0, y1):
    """The stretch of a line of (x, y) with rising y that lies in y0..y1."""
    def at(y):
        for (xa, ya), (xb, yb) in zip(line, line[1:]):
            if ya <= y <= yb:
                return xa + (xb - xa) * (y - ya) / max(1e-9, yb - ya)
        return line[0][0] if y < line[0][1] else line[-1][0]
    return [(at(y0), y0)] + [(x, y) for x, y in line if y0 < y < y1] + [(at(y1), y1)]
