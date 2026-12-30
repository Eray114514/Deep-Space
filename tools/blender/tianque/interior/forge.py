"""Modelling kit of the Tianque interior.

Extends the polygon kit of the Zhenhai berth with what a precise machined
interior needs: plates of any outline with openings and a narrow chamfer,
pockets, real seams, light channels. Dimensions in metres.

Local axes of every helper: X right, Y up, +Z towards the eye. A plate at
height z has its visible face at z and its body behind it.
"""
import math
import sys
from contextlib import contextmanager
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
YARD = HERE.parents[1] / 'zhenhai' / 'hangar'
if str(YARD) not in sys.path:
    sys.path.append(str(YARD))

import kit as yard_kit
from finish import *
from finish import FINISH, LAMP_GAIN
from plan import *

# The yard's stage and bake modules read these tables from their own kit.
yard_kit.FINISH.clear()
yard_kit.FINISH.update(FINISH)
yard_kit.LAMP_GAIN = LAMP_GAIN
from kit import Kit


# ---- outlines: lists of (x, y), counter clockwise

def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def cut(x0, y0, x1, y1, c, corners='1111'):
    """Rectangle with corners cut at 45 degrees. `corners` switches lower
    left, lower right, upper right, upper left."""
    c = min(c, .499 * (x1 - x0), .499 * (y1 - y0))
    k = [c if f != '0' else 0 for f in corners]
    out = []
    for (x, y), (ax, ay), (bx, by), d in (
            ((x0, y0), (0, 1), (1, 0), k[0]), ((x1, y0), (-1, 0), (0, 1), k[1]),
            ((x1, y1), (0, -1), (-1, 0), k[2]), ((x0, y1), (1, 0), (0, -1), k[3])):
        if d:
            out += [(x + ax * d, y + ay * d), (x + bx * d, y + by * d)]
        else:
            out.append((x, y))
    return out


def fillet(points, r, steps=5):
    """Round the corners of an outline. `r` is one radius or one per corner."""
    n = len(points)
    radii = [r] * n if np.isscalar(r) else list(r)
    out = []
    for i, p in enumerate(points):
        p = np.array(p, float)
        a, b = np.array(points[i - 1], float) - p, np.array(points[(i + 1) % n], float) - p
        la, lb = np.linalg.norm(a), np.linalg.norm(b)
        a, b = a / la, b / lb
        ang = math.acos(float(np.clip(a @ b, -1, 1)))
        if radii[i] <= 0 or ang > math.pi - 1e-3:
            out.append(tuple(p))
            continue
        t = min(radii[i] / math.tan(ang / 2), .49 * la, .49 * lb)
        rad = t * math.tan(ang / 2)
        c = p + (a + b) / np.linalg.norm(a + b) * (rad / math.sin(ang / 2))
        s, e = p + a * t - c, p + b * t - c
        a0, a1 = math.atan2(s[1], s[0]), math.atan2(e[1], e[0])
        d = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        out += [(float(c[0] + rad * math.cos(a0 + d * k / steps)), float(c[1] + rad * math.sin(a0 + d * k / steps)))
                for k in range(steps + 1)]
    return out


def rounded(x0, y0, x1, y1, r, steps=5):
    return fillet(rect(x0, y0, x1, y1), min(r, .49 * (x1 - x0), .49 * (y1 - y0)), steps)


def circle(x, y, r, n=32):
    return [(x + r * math.cos(2 * math.pi * i / n), y + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def slot(x0, x1, y, r, n=10):
    """Stadium: a slot of radius r from x0 to x1 (centres of its ends)."""
    return [(x1 + r * math.sin(math.pi * i / n), y - r * math.cos(math.pi * i / n)) for i in range(n + 1)] \
        + [(x0 - r * math.sin(math.pi * i / n), y + r * math.cos(math.pi * i / n)) for i in range(n + 1)]


def flipped(points, x=0.0):
    """Mirror an outline about a vertical line and keep it counter clockwise."""
    return [(2 * x - a, b) for a, b in reversed(points)]


def shifted(points, dx, dy=0.0):
    return [(a + dx, b + dy) for a, b in points]


def offset(points, d):
    """Mitred offset, positive inwards."""
    n = len(points)
    out = []
    for i in range(n):
        p = np.array(points[i], float)
        a = p - np.array(points[i - 1], float)
        b = np.array(points[(i + 1) % n], float) - p
        a /= max(1e-12, np.linalg.norm(a))
        b /= max(1e-12, np.linalg.norm(b))
        na, nb = np.array([-a[1], a[0]]), np.array([-b[1], b[0]])
        k = d / max(.25, 1 + float(na @ nb))
        out.append(tuple(p + (na + nb) * k))
    return out


class Forge(Kit):
    """See the module docstring. `col` is a linear albedo from finish.py."""

    # ---- frames

    @contextmanager
    def gate(self):
        """The gate frame of plan.py."""
        with self.frame((0, -22, -184), (-1, 0, 0), (0, 1, 0)):
            yield

    @contextmanager
    def face_right(self, u, y=0.0):
        """Inside the gate frame: a wall at u whose face looks towards -u, so
        the lining on the right hand side of the passage. Local X runs into
        the picture along +w from w = 0, local Z points to the middle."""
        with self.frame((u, y, 0), (0, 0, 1), (0, 1, 0)):
            yield

    @contextmanager
    def lying(self, x=0.0, y=0.0, z=0.0):
        """Local XY on a horizontal surface at height y, facing up. Local X
        stays right, local Y points away from the eye."""
        with self.frame((x, y, z), (1, 0, 0), (0, 0, -1)):
            yield

    @contextmanager
    def pitched(self, x, y, z, degrees):
        """A face that leans back: 0 upright, 90 lying on its back."""
        a = math.radians(degrees)
        with self.frame((x, y, z), (1, 0, 0), (0, math.cos(a), -math.sin(a))):
            yield

    # ---- plates

    def sheet(self, outline, z, fin, col, holes=()):
        """A flat face at z with openings, looking along +Z."""
        if not holes:
            if _convex(outline):
                return self.mesh([(x, y, z) for x, y in outline], [tuple(range(len(outline)))], fin, col)
        from mathutils import Vector
        from mathutils.geometry import tessellate_polygon
        loops = [list(outline)] + [list(h) for h in holes]
        pts = [p for loop in loops for p in loop]
        faces = []
        for a, b, c in tessellate_polygon([[Vector((x, y, 0)) for x, y in loop] for loop in loops]):
            (ax, ay), (bx, by), (cx, cy) = pts[a], pts[b], pts[c]
            area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
            if abs(area) > 1e-10:
                faces.append((a, b, c) if area > 0 else (a, c, b))
        self.mesh([(x, y, z) for x, y in pts], faces, fin, col)

    def band(self, lower, upper, z0, z1, fin, col):
        """Strip between two outlines of equal length: a chamfer, a wall or a
        splay. Looks away from the outline's inside when it is walked from
        `lower` at z0 to `upper` at z1."""
        n = len(lower)
        pts = [(x, y, z0) for x, y in lower] + [(x, y, z1) for x, y in upper]
        self.mesh(pts, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], fin, col)

    def plate(self, outline, z, depth, fin, col, bevel=.006, holes=(), edge=None, rim=None, skip=False):
        """Solid sheet with a chamfered rim. Openings get the same chamfer and
        a wall down to the back. `rim` colours the chamfer, `edge` is an
        optional (finish, colour) of the walls; `skip` leaves the walls out."""
        b = min(bevel, depth)
        ring = offset(outline, b) if b else outline
        opened = [offset(h, -b) if b else h for h in holes]
        self.sheet(ring, z, fin, col, opened)
        side, tone = edge or (fin, col)
        rimmed = rim or col
        if b:
            self.band(outline, ring, z - b, z, fin, rimmed)
        if depth > b and not skip:
            self.band(outline, outline, z - depth, z - b, side, tone)
        for h, o in zip(holes, opened):
            if b:
                self.band(o, h, z, z - b, fin, rimmed)
            if depth > b:
                self.band(h, h, z - b, z - depth, side, tone)

    def pocket(self, outline, z, depth, fin, col, wall=None, bevel=0.0):
        """Recess in a surface at z: floor and walls, seen from the front."""
        side, tone = wall or (fin, col)
        self.band(outline, offset(outline, bevel) if bevel else outline, z, z - depth, side, tone)
        self.sheet(offset(outline, bevel) if bevel else outline, z - depth, fin, col)

    def tray(self, outline, z, depth, fin, col, lip=.012, lipcol=None, floor=None):
        """A pocket with its own thin machined lip standing on the surface."""
        self.band(offset(outline, -lip), offset(outline, -lip), z - .002, z + .003, 'alloy', lipcol or ALLOY)
        self.sheet(offset(outline, -lip), z + .003, 'alloy', lipcol or ALLOY, [outline])
        self.band(outline, outline, z + .003, z - depth, fin, col)
        f, c = floor or (fin, col)
        self.sheet(outline, z - depth, f, c)

    def field(self, cells, z, depth, fin, col, gap=.010, bevel=.006, backing=None, holes=None):
        """Panels laid edge to edge with an open joint between them. `cells`
        are outlines that share their edges; each is drawn back by half the
        gap. A single dark backing closes the joints."""
        for i, cell in enumerate(cells):
            tone = col[i % len(col)] if isinstance(col, list) else col
            self.plate(offset(cell, gap / 2), z, depth, fin, tone, bevel, (holes or {}).get(i, ()), edge=('graphite', INK))
        if backing:
            self.sheet(backing, z - depth, 'graphite', INK)

    # ---- the gate's own shapes

    def moulding(self, rows, fin, col, span=None):
        """Sweep a section round the opening of the gate, floor to floor.
        `rows` are (grow, w): how far outside the clear opening, and how deep.
        List them from the back edge over the inner face to the front edge.
        `fin` and `col` may be lists with one entry per strip. `span` limits
        the path: 'right', 'top' or 'left'."""
        def path(grow, w):
            p = opening(grow)
            p = [p[1], p[2], p[3], p[4], p[5], p[0]]
            if span:
                p = {'right': p[:2], 'top': p[1:5], 'left': p[4:]}[span]
            return [(x, y, w) for x, y in p]
        for i, (a, b) in enumerate(zip(rows, rows[1:])):
            f = fin[i] if isinstance(fin, list) else fin
            c = col[i] if isinstance(col, list) else col
            if f is None:
                continue
            lower, upper = path(*a), path(*b)
            n = len(lower)
            self.mesh(lower + upper, [(j, n + j, n + j + 1, j + 1) for j in range(n - 1)], f, c)

    @contextmanager
    def overhead(self, y, w=0.0):
        """Inside the gate frame: a ceiling at height y seen from below.
        Local X stays right, local Y runs along +w."""
        with self.frame((0, y, w), (1, 0, 0), (0, 0, 1)):
            yield

    @contextmanager
    def corner(self, grow=0.0):
        """The 45 degree corner on the right, seen from inside. Local X runs
        along +w, local Y up the slope from its middle."""
        p = opening(grow)
        (ax, ay), (bx, by) = p[2], p[3]
        with self.frame(((ax + bx) / 2, (ay + by) / 2, 0), (0, 0, 1), (bx - ax, by - ay, 0)):
            yield

    # ---- small parts

    def screw(self, x, y, z, r=.009, col=DARK_ALLOY):
        """Countersunk socket screw. Its head stands half a millimetre proud,
        so it needs no hole in the plate."""
        n = 18
        self.band(circle(x, y, r, n), circle(x, y, r, n), z, z + .0006, 'steel', col)
        self.sheet(circle(x, y, r, n), z + .0006, 'steel', col)
        self.sheet(circle(x, y, r * .50, 6), z + .0010, 'void', INK)

    def louvre(self, x0, y0, x1, y1, z, pitch=.05, depth=.05, fin='grille', col=GRAPHITE, blade=.006):
        """Real inclined blades in a dark box. Set it in an opening."""
        self.pocket(rect(x0, y0, x1, y1), z, depth * 1.6, 'void', INK, ('graphite', INK))
        n = max(1, round((y1 - y0) / pitch))
        s = (y1 - y0) / n
        for i in range(n):
            y = y0 + s * i
            self.prism_x([(y + s * .12, z - depth), (y + s * .12 + blade, z - depth), (y + s * .98, z - .002), (y + s * .98 - blade, z - .002)],
                         x0, x1, fin, col)

    def prism_x(self, section, x0, x1, fin, col, caps=False):
        """Extrude a (y, z) section along X. Either winding is accepted."""
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(section, section[1:] + section[:1]))
        s = section if area > 0 else section[::-1]
        n = len(s)
        pts = [(x0, y, z) for y, z in s] + [(x1, y, z) for y, z in s]
        faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
        if caps:
            faces += [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
        self.mesh(pts, faces, fin, col)

    def channel_light(self, x0, y0, x1, y1, z, colour=DAY, power=None, depth=.03, group='main', gain=1.0, name=None):
        """Recessed luminaire: a slot with a diffuser set back in it. The
        light it throws is an area lamp of `power` watts just in front."""
        self.pocket(rect(x0, y0, x1, y1), z, depth, 'graphite', INK, ('alloy', DARK_ALLOY))
        m = min(.004, .2 * (y1 - y0), .2 * (x1 - x0))
        self.sheet(rect(x0 + m, y0 + m, x1 - m, y1 - m), z - depth + .004, 'lamp', tuple(c * gain for c in colour))
        if power:
            self.light('area', ((x0 + x1) / 2, (y0 + y1) / 2, z + .012), (0, 0, 1), colour, power,
                       size=x1 - x0, size_y=y1 - y0, spread=math.radians(165), group=group)

    # ---- lettering stays readable in a mirrored frame

    def text(self, body, size, fin, col, font='light', align='l', spacing=1.0, lift=.0012, x=0.0, y=0.0, z=0.0):
        """Lettering with its baseline from (x, y), `lift` above z. `align`
        tells which end the anchor is; in a mirrored frame the block lands on
        the mirrored spot and still reads."""
        turned = self.flip
        if turned:
            align = {'l': 'r', 'r': 'l', 'c': 'c'}[align]
        with self.at(x, y, z + lift, mirror='x' if turned else None):
            return super().text(body, size, fin, col, font, align, spacing, 0.0)

    # ---- live displays

    def screen(self, x0, y0, x1, y1, z, slot, gain=1.0):
        """A display face at z showing one slot (u0, v0, u1, v1) of the screen
        atlas, v counted from the top."""
        u0, v0, u1, v1 = slot
        if self.flip:
            u0, u1 = u1, u0
        points = [self.world((x, y, z)) for x, y in rect(x0, y0, x1, y1)]
        uv = [(u0, v1), (u1, v1), (u1, v0), (u0, v0)]
        if self.flip:
            points, uv = points[::-1], uv[::-1]
        self.displays.append(dict(points=points, uv=uv, gain=gain))

    def __init__(self, seed=101):
        super().__init__(seed)
        self.displays = []


def _convex(points):
    n = len(points)
    for i in range(n):
        (ax, ay), (bx, by), (cx, cy) = points[i - 1], points[i], points[(i + 1) % n]
        if (bx - ax) * (cy - by) - (by - ay) * (cx - bx) < -1e-9:
            return False
    return True
