"""Plan of the A01 flight deck, and the frames its parts are drawn in.

Metres. Two frames are used, both with the floor at height 0:

  deck   x and z of the berth: +z out through the door, x = 0 on the axis
  flank  the hall seen from its middle, looking at the wall on the +x side:
         X = berth z, Y = height, Z towards the axis (so the wall at x = 62
         is the plane Z = -62). The other side is drawn mirrored.

The section of the hall is one line: up the wall, over the slope, along the
roof. RIB is that line on the inner face of the six ribs, SHELL is where the
cladding between them lies: a low upright wall with the bays and the crew
gallery, then one tall face that leans in, then the roof. `run` gives the plane
of one of its stretches.

What must stay clear is checked by hangartest.js: the aprons where people
walk (|x| < 37), and the ship with its way out (|x| < 28 up to 36 m).
"""
from forge import *

FLOOR = -22
RIBS = [-29.0, -55.0, -81.0, -107.0, -133.0, -159.0]
HALF = 2.3                       # half the breadth of a rib
RIB = [(60.0, 0.0), (60.0, 13.6), (47.0, 50.5), (0.0, 50.5)]
DEEP = 2.0                       # the cladding lies this far behind the ribs
FRONT_FACE = -10.0               # z of the wall round the outer door
AFT_FACE = -178.0                # z of the wall with the pressure gate
PAD = -94.0

# Heights of the side walls
STOREY = 7.6                     # opening of the bays on the floor
GALLERY = 9.6                    # floor of the crew gallery
GALLERY_TOP = 13.2
LEDGE = 14.4                     # top of the gallery's roof, where the long wall light lies
LIT = (2, 3, 4)                  # the bays over the pad, under the great luminaires

BAYS = [(b + HALF, a - HALF) for a, b in zip([FRONT_FACE + HALF] + RIBS, RIBS + [AFT_FACE - HALF])]
WASH = (.93, .97, 1.0)           # the long wall lights


def shell_line(d=DEEP):
    """The section of the hall, moved outwards by d."""
    return [tuple(p) for p in _parallel(RIB, d)]


def _parallel(path, d):
    p = [np.array(q, float) for q in path]
    n = []
    for a, b in zip(p, p[1:]):
        t = (b - a) / np.linalg.norm(b - a)
        n.append(np.array([t[1], -t[0]]))
    out = [p[0] + n[0] * d]
    for i in range(1, len(p) - 1):
        m = n[i - 1] + n[i]
        out.append(p[i] + m * (d / (1 + float(n[i - 1] @ n[i]))))
    out.append(p[-1] + n[-1] * d)
    return out


SHELL = shell_line()
SLOPE = math.dist(SHELL[1], SHELL[2])


def clip(cell, *edges):
    """What is left of a convex cell on the positive side of every edge f(p)."""
    for f in edges:
        out = []
        for i, q in enumerate(cell):
            p = cell[i - 1]
            a, b = f(p), f(q)
            if a * b < -1e-9:
                t = a / (a - b)
                out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
            if b >= -1e-9:
                out.append(q)
        cell = [q for i, q in enumerate(out) if math.dist(q, out[i - 1]) > 1e-4]
        if len(cell) < 3:
            return None
    return cell


def left_of(a, b, gap=0.0):
    """Edge function: distance to the left of the line a -> b, less a gap."""
    L = math.dist(a, b)
    return lambda p: ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L - gap


# keeps a cell of an end wall inside the lining of the hall
INSIDE = [left_of(SHELL[1], SHELL[2], .05), lambda p: SHELL[0][0] - p[0]]


def split(a, b, shares):
    """Cut the stretch a..b in the given proportions."""
    total, at, out = sum(shares), a, []
    for s in shares:
        out.append((at, at + (b - a) * s / total))
        at = out[-1][1]
    return out


class Deck(Forge):
    @contextmanager
    def deck(self):
        with self.at(0, FLOOR, 0):
            yield

    @contextmanager
    def flank(self, side=1):
        with self.at(0, FLOOR, 0, mirror=None if side > 0 else 'x'):
            with self.frame((0, 0, 0), (0, 0, 1), (0, 1, 0)):
                yield

    @contextmanager
    def run(self, p, q):
        """Inside `flank`: the plane from p to q, both (distance from the
        axis, height). X along the hall, Y from p towards q, Z into the hall."""
        with self.frame((0, p[1], -p[0]), (1, 0, 0), (0, q[1] - p[1], p[0] - q[0])):
            yield

    def arch(self, section, path, at, fin, col, caps=False):
        """Sweep a section along a stretch of the hall's section line, inside
        `flank`. Section points are (d, w): d outwards from the line, w along
        the hall. List them with w rising over the face that is seen."""
        rows = [[(at + w, y, -x) for x, y in _parallel(path, d)] for d, w in section]
        m = len(path)
        for i, (a, b) in enumerate(zip(rows, rows[1:])):
            f = fin[i] if isinstance(fin, list) else fin
            c = col[i] if isinstance(col, list) else col
            self.mesh(a + b, [(j, m + j, m + j + 1, j + 1) for j in range(m - 1)], f, c)
        if caps:
            f, c = (fin[0], col[0]) if isinstance(fin, list) else (fin, col)
            self.mesh([r[0] for r in rows], [tuple(reversed(range(len(rows))))], f, c)
            self.mesh([r[-1] for r in rows], [tuple(range(len(rows)))], f, c)

    def bar(self, x0, x1, y0, y1, z0, z1, fin, col, b=.04, skip=()):
        """A beam with broken edges."""
        self.cbox((x0, y0, z0), (x1, y1, z1), fin, col, b, skip)

    def softbox(self, x0, y0, x1, y1, z, colour, power, depth, splay, gain=.55, bars=0, fin='shell', col=PALE, spread=160):
        """A large luminaire: pale splayed sides, a diffuser deep inside."""
        outer, inner = rect(x0, y0, x1, y1), rect(x0 + splay, y0 + splay, x1 - splay, y1 - splay)
        self.band(outer, outer, z, z - .25, 'graphite', GRAPHITE)
        self.band(outer, inner, z - .25, z - depth, fin, col)
        self.sheet(inner, z - depth, 'lamp', tuple(c * gain for c in colour))
        for i in range(bars):
            x = inner[0][0] + (inner[1][0] - inner[0][0]) * (i + 1) / (bars + 1)
            self.box((x - .09, y0, z - depth), (x + .09, y1, z - .5), 'graphite', IRON, only=['+x', '-x', '+z'])
        self.light('area', ((x0 + x1) / 2, (y0 + y1) / 2, z - .3), (0, 0, 1), colour, power,
                   size=x1 - x0 - splay, size_y=y1 - y0 - splay, spread=math.radians(spread))
