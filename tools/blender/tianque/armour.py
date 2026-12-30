"""Fitted armour for the gates, towers and terminals. Metres, Y up.

Every solid is a convex block given by its outer planes. Its edges are cut
back by real chamfers and each face is covered with plates that stop short
of one another, so a joint is a groove down to a dark bed. Broad faces are
laid in strakes at heights shared by the whole hull. Openings in a
face hold occupied decks, service trenches or small berths. Nothing made
here goes through the bevel stage.

Seen from orbit a hull is flat sheets of paint and lit windows. That is the
shell layer. The others sort what lies between by the range it reads at.
"""
from contextlib import contextmanager
from math import atan2, ceil, cos, floor, hypot, radians, sin, tau
import random
from mathutils import Matrix, Vector

UP = Vector((0, 1, 0))
PANE = 4.2
STOREY = 4.8
FAR = 2e5
# Hull paints.
HULL = (.156, .170, .178, 0)
SHELL = (.445, .448, .430, 0)
PALE = (.41, .394, .354, 0)
ASH = (.235, .238, .232, 0)
MID = (.077, .087, .096, 0)
DEEP = (.036, .043, .049, 0)
FLOOR = (.052, .059, .065, 0)
# Parts of the kit that hang on a wall: their second axis climbs it.
WALLED = ('shelf', 'ribbo', 'strip', 'boom0', 'boom1', 'cliff', 'ledge', 'slot0', 'slot1', 'bank0', 'bank1', 'berth')
# Sealed glazing in the sun. The decks behind an opening use 'atrium' etc.
DOME = (.076, .051, .036, 1.1)


# Hull letters as convex pieces on a 5 x 7 grid, with 45 degree corners.
GLYPHS = {
    '0': [((0, 1.4), (1.3, 1.4), (1.3, 5.6), (0, 5.6)), ((3.7, 1.4), (5, 1.4), (5, 5.6), (3.7, 5.6)), ((1.4, 0), (3.6, 0), (3.6, 1.3), (1.4, 1.3)), ((1.4, 5.7), (3.6, 5.7), (3.6, 7), (1.4, 7)),
          ((1.3, 0), (1.3, 1.3), (0, 1.3)), ((3.7, 0), (5, 1.3), (3.7, 1.3)), ((5, 5.7), (3.7, 7), (3.7, 5.7)), ((1.3, 7), (0, 5.7), (1.3, 5.7))],
    '1': [((2, 0), (3.4, 0), (3.4, 7), (2, 7)), ((1.9, 7), (.5, 5.6), (.5, 4.4), (1.9, 5.5))],
    '2': [((0, 0), (5, 0), (5, 1.3), (0, 1.3)), ((0, 1.4), (1.7, 1.4), (5, 4.2), (5, 4.6), (3.7, 4.6)), ((3.7, 4.7), (5, 4.7), (5, 5.6), (3.7, 5.6)), ((3.7, 5.7), (5, 5.7), (3.7, 7)), ((1.3, 5.7), (3.6, 5.7), (3.6, 7), (1.3, 7)), ((1.2, 7), (0, 5.7), (1.2, 5.7)), ((0, 4.7), (1.3, 4.7), (1.3, 5.6), (0, 5.6))],
    'T': [((0, 5.7), (5, 5.7), (5, 7), (0, 7)), ((1.8, 0), (3.2, 0), (3.2, 5.6), (1.8, 5.6))],
    'Q': [((0, 1.4), (1.3, 1.4), (1.3, 5.6), (0, 5.6)), ((3.7, 1.8), (5, 1.8), (5, 5.6), (3.7, 5.6)), ((1.4, 0), (3.1, 0), (3.1, 1.3), (1.4, 1.3)), ((1.4, 5.7), (3.6, 5.7), (3.6, 7), (1.4, 7)),
          ((1.3, 0), (1.3, 1.3), (0, 1.3)), ((5, 5.7), (3.7, 7), (3.7, 5.7)), ((1.3, 7), (0, 5.7), (1.3, 5.7)), ((3.2, 1.2), (4.5, 0), (5.3, .7), (3.6, 2.3), (2.8, 1.6))],
}


def clip(poly, a, b, c, g):
    """Keep a*x+b*y <= c. A vertex carries the half-gap of the edge it starts."""
    side = [a*p[0]+b*p[1]-c for p in poly]
    out = []
    for i, p in enumerate(poly):
        j = (i+1) % len(poly)
        q = poly[j]
        if side[i] <= 1e-9:
            out.append(p)
            if side[j] > 1e-9:
                t = side[i]/(side[i]-side[j])
                out.append((p[0]+(q[0]-p[0])*t, p[1]+(q[1]-p[1])*t, g))
        elif side[j] < -1e-9:
            t = side[i]/(side[i]-side[j])
            out.append((p[0]+(q[0]-p[0])*t, p[1]+(q[1]-p[1])*t, p[2]))
    n = len(out)
    return [p for i, p in enumerate(out)
            if hypot(p[0]-out[(i+1) % n][0], p[1]-out[(i+1) % n][1]) > 1e-5]


def area(poly):
    return .5*sum(p[0]*q[1]-q[0]*p[1] for p, q in zip(poly, poly[1:]+poly[:1]))


def bounds(poly):
    x, y = [p[0] for p in poly], [p[1] for p in poly]
    return min(x), max(x), min(y), max(y)


def edges(poly):
    """Outward normal, offset and length of every edge."""
    for p, q in zip(poly, poly[1:]+poly[:1]):
        dx, dy = q[0]-p[0], q[1]-p[1]
        n = hypot(dx, dy)
        yield dy/n, -dx/n, (dy*p[0]-dx*p[1])/n, n


def shrink(poly):
    out = poly
    for p, (a, b, c, n) in zip(poly, edges(poly)):
        if p[2] <= 0: continue
        out = clip(out, a, b, c-p[2], p[2])
        if len(out) < 3: return []
    return out


def mitre(poly, lip):
    """Move cut edges in by `lip`, keeping one vertex per vertex."""
    rows = [(a, b, c-(lip if p[2] > 0 else 0)) for p, (a, b, c, n) in zip(poly, edges(poly))]
    out = []
    for i, p in enumerate(poly):
        (a, b, c), (d, e, f) = rows[i-1], rows[i]
        det = a*e-b*d
        if abs(det) < 1e-4: out.append((p[0]-d*lip, p[1]-e*lip, p[2]))
        else: out.append(((c*e-b*f)/det, (a*f-c*d)/det, p[2]))
    return out


def rect(x0, x1, y0, y1, g=.01):
    return [(x0, y0, g), (x1, y0, g), (x1, y1, g), (x0, y1, g)]


class Sheet:
    """Flat construction plane. Local x is level, local y climbs the face."""
    def __init__(self, normal, origin, along=None):
        self.n = Vector(normal).normalized()
        x = Vector(along) if along else UP.cross(self.n)
        if x.length < .08: x = Vector((1, 0, 0))
        self.x = (x-self.n*x.dot(self.n)).normalized()
        self.y = self.n.cross(self.x)
        self.o = Vector(origin)

    def at(self, x, y, z=0.):
        return self.o+self.x*x+self.y*y+self.n*z

    def normal(self):
        return self.n

    def local(self, p):
        d = Vector(p)-self.o
        return d.dot(self.x), d.dot(self.y)


def turn(poly, c, s):
    return [(p[0]*c-p[1]*s, p[0]*s+p[1]*c, p[2]) for p in poly]


def bright(coat):
    """Shade of a sheet against the paint the kit is drawn in."""
    return min(2.3, max(.5, sum(coat[:3])/.504))


def plant(coat, r):
    """Paint of the machinery on a sheet. It is dark on the white shells and
    light on the dark beds. In one shade the two read as a single casting."""
    k = sum(coat[:3])
    return r.choice((.42, .5, .6, .6, .75, 1.05)) if k > .8 else r.choice((1, 1.3, 1.7, 2.1)) if k < .36 else r.choice((.55, .7, 1, 1.5))


class Shop:
    """One build fills three layers: `shell` for any range, `trim` for the
    joints and decks that resolve within some twenty kilometres and `fine`
    for the parts that need a few hundred metres."""
    def __init__(self, seed, palette):
        self.seed = seed
        self.rng = random.Random(seed)
        self.palette = palette
        self.layers = {k: [] for k in ('shell', 'trim', 'fine')}
        self.faces = self.layers['trim']
        self.lamps = []
        self.kits = []
        self.free = None
        self.blocks = []
        self.block_now = None
        self.runs = {}
        self.prints = []
        self.charts = {k: {} for k in self.layers}
        self.round = {k: [] for k in self.layers}
        self.layer = 'trim'

    @contextmanager
    def on(self, layer):
        keep = self.layer
        self.layer, self.faces = layer, self.layers[layer]
        yield
        self.layer, self.faces = keep, self.layers[keep]

    def tone(self, coat, gain=1.):
        r, g, b, w = self.palette[coat] if isinstance(coat, str) else coat
        # Fitted paint carries its baked work light in the finish code, and
        # glazing is marked so the occlusion bake leaves its colour alone.
        if w == 0: w = -22.004
        if w == 1: w = 1.25
        return (r*gain, g*gain, b*gain, w)

    def face(self, coat, points):
        self.faces.append((self.tone(coat), points))

    def mass(self, coat, points):
        """Polygon that has to read from orbit."""
        self.layers['shell'].append((self.tone(coat), points))

    def lamp(self, at, aim, power, reach, cone=-.2):
        """Work light: metres, unit direction, peak irradiance at 1/3 reach."""
        self.lamps.append((Vector(at), Vector(aim).normalized(), power, reach, cone))

    def tube(self, points, d, coat, n=8, twist=0.):
        """Straight or bent run with mitred corners."""
        line = [Vector(p) for p in points]
        rings, last = [], None
        for i, p in enumerate(line):
            t = (line[min(i+1, len(line)-1)]-line[max(i-1, 0)]).normalized()
            u = last-t*last.dot(t) if last else t.cross(UP if abs(t.y) < .9 else Vector((0, 0, 1)))
            u.normalize()
            last, v = u, t.cross(u)
            rings.append([p+(u*cos(tau*(j+.5)/n+twist)+v*sin(tau*(j+.5)/n+twist))*(d*.5) for j in range(n)])
        self.loft(rings, coat)

    def loft(self, rings, coat, caps=True):
        n = len(rings[0])
        if caps:
            self.face(coat, rings[0][::-1])
            self.face(coat, rings[-1])
        for q, r in zip(rings, rings[1:]):
            for i in range(n):
                j = (i+1) % n
                if n > 5: self.round[self.layer].append(len(self.faces))
                self.face(coat, [q[i], q[j], r[j], r[i]])

    def box(self, at, x, y, z, size, coat, cut=0., side=None):
        """Oriented box, optionally with chamfered long edges about z."""
        at, x, y, z = Vector(at), Vector(x), Vector(y), Vector(z)
        a, b, c = (s/2 for s in size)
        cut = min(cut, a*.8, b*.8)
        loop = [(-a, -b), (a, -b), (a, b), (-a, b)] if cut <= 0 else [
            (-a+cut, -b), (a-cut, -b), (a, -b+cut), (a, b-cut), (a-cut, b), (-a+cut, b), (-a, b-cut), (-a, -b+cut)]
        lo, hi = ([at+x*i+y*j+z*k for i, j in loop] for k in (-c, c))
        self.face(side or coat, lo[::-1])
        self.face(coat, hi)
        for i in range(len(loop)):
            j = (i+1) % len(loop)
            self.face(side or coat, [lo[i], lo[j], hi[j], hi[i]])

    def take(self, other, m):
        """Add a finished assembly at a rigid placement."""
        if other.blocks:
            other.prune()
            other.blocks = []
        turn = m.to_3x3()
        for k, rows in other.layers.items():
            n = len(self.layers[k])
            self.round[k] += [i+n for i in other.round[k]]
            self.charts[k].update({i+n: c for i, c in other.charts[k].items()})
            self.layers[k] += [(coat, [m @ Vector(p) for p in points]) for coat, points in rows]
        self.lamps += [(m @ at, turn @ aim, *rest) for at, aim, *rest in other.lamps]
        self.kits += [(name, m @ at, turn @ x, turn @ y, gain, None) for name, at, x, y, gain, _ in other.kits]

    def place(self, name, f, x, y, z=0., turn=0., gain=1.):
        """Set down a part of the kit. `free` keeps flight paths open. Says
        whether it found room."""
        along = f.x*cos(turn)+f.y*sin(turn)
        part = name, f.at(x, y, z), along, f.n.cross(along) if name[:5] in WALLED else f.n
        if self.free:
            from kit import corners
            if not all(self.free(p) for p in corners(*part)): return False
        self.kits.append((*part, gain, self.block_now))
        return True

    def covered(self, points):
        """Whether another solid swallows most of these points."""
        return sum(any(b is not self.block_now and b.inside(p) for b in self.blocks) for p in points)*2 > len(points)

    def prune(self):
        """Drop what later solids have buried."""
        def kept(name, at, x, y, gain, host):
            p = at+(x.cross(y) if name[:5] in WALLED else y)*3
            return not any(b is not host and b.inside(p) for b in self.blocks)
        self.kits = [k for k in self.kits if kept(*k)]

    # ---- plates ---------------------------------------------------------
    def block(self, f, x0, x1, y0, y1, z0, z1, coat, side='steel', lip=0.):
        """Raised rectangular part on a facet. The back stays open."""
        self.plate(f, rect(x0, x1, y0, y1, 1e-6), z1, -z0, lip, coat, side)

    def bar(self, f, x0, x1, y0, y1, z0, z1, coat, side='steel', upright=False):
        """The same between two stops, without the ends."""
        q = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        self.plate(f, [(x, y, 1e-6 if i % 2 == upright else 0) for i, (x, y) in enumerate(q)], z1, -z0, 0, coat, side)

    def plate(self, f, poly, top=0., depth=2., lip=.3, coat='pearl', wall='steel', grid=0., inlay=None, far=False):
        """`far` leaves the flat of the sheet to the shell layer."""
        p = shrink(poly)
        if len(p) < 3: return None
        short = min(e[3] for e in edges(p))
        if short < .05: return None
        lip = min(lip, short*.24)
        t = mitre(p, lip) if lip else p
        paint, dark = self.tone(coat), wall and self.tone(wall)
        flats = self.layers['shell'] if far else self.faces
        edge = tuple(min(1., c*1.05) for c in paint[:3])+(paint[3],)
        flat = [t]
        if grid and not inlay:
            p, t, flat = self.lattice(p, t, grid)
        lo = [f.at(x, y, -depth) for x, y, g in p]
        mid = [f.at(x, y, top-lip*.8) for x, y, g in p]
        hi = [f.at(x, y, top) for x, y, g in t]
        n = len(p)
        for i in range(n):
            if p[i][2] <= 0: continue
            j = (i+1) % n
            if wall and top+depth > lip: self.faces.append((dark, [lo[i], lo[j], mid[j], mid[i]]))
            if lip: self.faces.append((edge, [mid[i], mid[j], hi[j], hi[i]]))
        if inlay:
            margin, drop, inner = inlay
            margin = min(margin, short*.3)
            a, b = mitre(t, margin), mitre(t, margin+drop*.7)
            if area(b) > 0:
                a3, b3 = [f.at(x, y, top) for x, y, g in a], [f.at(x, y, top-drop) for x, y, g in b]
                for i in range(n):
                    j = (i+1) % n
                    self.faces.append((paint, [hi[i], hi[j], a3[j], a3[i]]))
                    self.faces.append((dark, [a3[i], a3[j], b3[j], b3[i]]))
                self.face(inner, b3)
                return b
        if grid and len(flat) > 1:
            for cell in flat: flats.append((paint, [f.at(x, y, top) for x, y, g in cell]))
        else: flats.append((paint, hi))
        return t

    def lattice(self, p, t, step):
        """Vertices for baked light. Both rings get the same extra points."""
        a, b = [], []
        n = len(t)
        for i in range(n):
            j = (i+1) % n
            cuts = {0.}
            for k in (0, 1):
                lo, hi = t[i][k], t[j][k]
                if abs(hi-lo) < 1e-6: continue
                for m in range(ceil(min(lo, hi)/step), floor(max(lo, hi)/step)+1):
                    s = (m*step-lo)/(hi-lo)
                    if 1e-4 < s < 1-1e-4: cuts.add(s)
            last = -1
            for s in sorted(cuts):
                if s-last < 1e-5: continue
                last = s
                a.append((p[i][0]+(p[j][0]-p[i][0])*s, p[i][1]+(p[j][1]-p[i][1])*s, p[i][2]))
                b.append((t[i][0]+(t[j][0]-t[i][0])*s, t[i][1]+(t[j][1]-t[i][1])*s, t[i][2]))
        cells = []
        x0, x1, y0, y1 = bounds(t)
        for i in range(floor(x0/step), ceil(x1/step)):
            strip = clip(clip(t, -1, 0, -i*step, 1), 1, 0, (i+1)*step, 1)
            if len(strip) < 3: continue
            for j in range(floor(y0/step), ceil(y1/step)):
                cell = clip(clip(strip, 0, -1, -j*step, 1), 0, 1, (j+1)*step, 1)
                if len(cell) > 2 and area(cell) > 1e-3: cells.append(cell)
        return a, b, cells

    def divide(self, poly, size, gap, level=0):
        """Break a field into unequal plates with staggered joints."""
        x0, x1, y0, y1 = bounds(poly)
        w, h = x1-x0, y1-y0
        r = self.rng
        if max(w, h) < size*r.uniform(1., 1.55) or level > 8 or min(w, h) < size*.12: return [poly]
        t = r.choice((.5, .5, .42, .58, .36, .64, .31, .69))
        a, b, c = (1, 0, x0+w*t) if w > h*r.uniform(1.1, 1.7) else (0, 1, y0+h*t)
        return [p for q in (clip(poly, a, b, c, gap/2), clip(poly, -a, -b, -c, gap/2))
                if len(q) > 2 for p in self.divide(q, size, gap, level+1)]

    def seams(self, poly, pitch, gap):
        """A few long butts parallel to the long side of a sheet, some with
        a short make-up piece at one end."""
        r = self.rng
        x0, x1, y0, y1 = bounds(poly)
        wide = (x1-x0)*2.2 >= y1-y0
        u, v = ((1, 0), (0, 1)) if wide else ((0, 1), (1, 0))
        a, b, c, d = (x0, x1, y0, y1) if wide else (y0, y1, x0, x1)
        n = min(4, round((d-c)/(pitch*2.6)))
        lines = sorted(c+(d-c)*(i+1+r.uniform(-.27, .27))/(n+1) for i in range(n))
        out, rest = [], poly
        rows = []
        for t in lines:
            rows.append(clip(rest, *v, t, gap/2))
            rest = clip(rest, -v[0], -v[1], -t, gap/2)
        for row in rows+[rest]:
            if len(row) < 3: continue
            cuts = []
            if b-a > pitch*3 and r.random() < .6: cuts.append(a+(b-a)*r.choice((.14, .2, .27, .73, .8, .86)))
            if b-a > pitch*9: cuts.append(a+(b-a)*r.uniform(.4, .6))
            for t in sorted(cuts):
                left, row = clip(row, *u, t, gap/2), clip(row, -u[0], -u[1], -t, gap/2)
                if len(left) > 2: out.append(left)
                if len(row) < 3: break
            if len(row) > 2: out.append(row)
        return out

    def fittings(self, f, poly, top, tone):
        """Hatches, louvres and a marker lamp, kept to the rim of a sheet."""
        r = self.rng
        field = shrink([(x, y, 2.4) for x, y, g in poly])
        if len(field) < 3 or area(field) < 60: return
        rows = sorted(zip(field, edges(field)), key=lambda e: -e[1][3])[:3]
        p, (a, b, c, n) = r.choice(rows)
        g = Sheet(f.n, f.at(p[0], p[1], top), f.x*-b+f.y*a)
        x = n*r.uniform(.06, .5)
        kind = r.random()
        for i in range(r.choice((1, 2, 2, 3))):
            if kind < .55:
                w, h = r.choice(((2.2, 3.2), (3, 3), (4.4, 2.6)))
                if x+w > n*.94: break
                self.block(g, x, x+w, 0, h, -.1, .16, tone, 'steel', .1)
                self.block(g, x+w*.5-.35, x+w*.5+.35, h*.5-.12, h*.5+.12, .1, .3, 'steel', 'steel')
                x += w+1.3
            elif kind < .85:
                w = r.choice((3.6, 5.2, 7))
                if x+w > n*.94: break
                self.block(g, x, x+w, 0, 3, -.1, .1, 'steel', 'steel', .08)
                for k in range(5): self.block(g, x+.3, x+w-.3, .32+k*.52, .62+k*.52, 0, .26, tone, 'steel')
                x += w+1
            else:
                if x+1 > n*.94: break
                self.block(g, x, x+1, 0, .5, -.1, .35, 'steel', 'steel', .08)
                self.block(g, x+.2, x+.8, .1, .4, .3, .5, r.choice(('white', 'gold', 'running')), 'steel')
                x += r.uniform(9, 16)

    def print(self, f, triangles, coat):
        """Paint for the sheets fitted to this face from now on. It takes the
        level of each sheet and breaks off at the joints."""
        x, y = ([p[i] for t in triangles for p in t] for i in (0, 1))
        self.prints.append((f, triangles, coat, (min(x), max(x), min(y), max(y))))

    def mark(self, f, poly, z):
        """The part of every print that falls on one finished sheet."""
        for g, triangles, coat, (a, b, c, d) in self.prints:
            if g.n.dot(f.n) < .9999 or abs(g.n.dot(f.o-g.o)) > .01: continue
            own = [(*g.local(f.at(x, y)), 0) for x, y, _ in poly]
            x0, x1, y0, y1 = bounds(own)
            if a > x1 or b < x0 or c > y1 or d < y0: continue
            sides = list(edges(own))
            for t in triangles:
                q = [(x, y, 0) for x, y in t]
                for m, n, e, _ in sides:
                    if len(q) > 2: q = clip(q, m, n, e, 0)
                if len(q) > 2 and area(q) > 1e-4: self.face(coat, [g.at(x, y, z+.07) for x, y, _ in q])

    def armour(self, f, poly, style):
        """Sheets of one face. Castings are cut to length, broad faces are
        laid in strakes."""
        if style.get('bar'):
            p, q = max(zip(poly, poly[1:]+poly[:1]), key=lambda e: hypot(e[1][0]-e[0][0], e[1][1]-e[0][1]))
            lay = atan2(q[1]-p[1], q[0]-p[0])
            c, s = cos(lay), sin(lay)
            for q in self.lengths(turn(poly, c, -s), style['bar'], style['gap']): self.sheet(f, turn(q, c, s), style, style['coat'], 0, 1)
            return
        for row, cells, coat, rise, sunk in self.strakes(f, poly, style):
            if sunk: self.channel(f, row, style)
            elif style.get('lapped') and self.lapped(f, row, style, coat): continue
            for q in cells:
                self.sheet(f, q, style, coat, rise, self.rng.choice((.88, .94, .97, 1, 1, 1.03, 1.07)))
            if style.get('works') and not sunk:
                import dressing
                g, field = self.along(f, row, style['gap']/2)
                dressing.dress(self, g, field, rise, plant(self.tone(coat), self.rng), style, '%s/works/%.0f/%.0f/%.0f' % (self.seed, *f.at(*row[0][:2])))

    def lapped(self, f, row, style, coat):
        """Most strakes are built up of long plates that lap and stagger, as
        on the hull behind. The lanes keep their height, shade and overlap
        around a corner. Whole sheets in one paint look like a casting."""
        a, b = self.course(f)
        base, m = (f.o.y, f.y.y) if f.y.y > .3 else (f.o.x, 1)
        side = [a*x+b*y for x, y, g in row]
        run = [b*x-a*y for x, y, g in row]
        lo, hi, s0, s1 = min(side), max(side), min(run), max(run)
        lane = random.Random('%s/lapped/%.0f' % (self.seed, (lo*m+base)/4))
        if lane.random() < .24: return False
        r, y = self.rng, lo
        while y < hi-1:
            h = lane.choice((4.2, 6, 6, 9, 9, 13, 18))/m
            if hi-y-h < 4: h = hi-y
            shade, rise, k = lane.choice((1.04, 1, 1, .94, .88, .72, .52)), lane.choice((0, 0, .8, 1.5, 2.4, 3.2)), lane.random()
            strip = clip(clip(row, -a, -b, -y, .22), a, b, y+h, .22)
            y += h
            # Now and then a groove is left open down to the bed.
            if len(strip) < 3 or h < 7 and k < .16: continue
            look = dict(style, open=style.get('open', 0) if h > 12 else 0, rise=0)
            s = s0-r.uniform(0, 90)
            while s < s1 and len(strip) > 2:
                s += r.choice((26, 44, 70, 70, 110, 170))
                if s1-s < 12: s = s1+1
                plate, strip = clip(strip, b, -a, s, .16), clip(strip, -b, a, -s, .16)
                if len(plate) < 3 or r.random() < .035: continue
                self.sheet(f, plate, look, coat, rise+r.choice((0, 0, 0, .5, -.4)), shade*r.choice((.8, .92, .97, 1, 1, 1.03, 1.06)))
        return True

    def along(self, f, poly, rim=-1):
        """A strake in its own frame, x along the run. Edges that are not
        joints to the next strake are marked."""
        a, b = self.course(f)
        g = Sheet(f.n, f.o, f.x*b-f.y*a)
        return g, [(b*x-a*y, a*x+b*y, -1 if abs(w-rim) < 1e-6 else 0) for x, y, w in poly]

    def course(self, f):
        a, b = (0, f.y.y) if f.y.y > .3 else (f.x.x, f.y.x)
        m = hypot(a, b)
        return a/m, b/m

    def channel(self, f, row, style):
        """A run left open down to the bed, with a floor to stand on."""
        import dressing
        depth = style['depth']
        floor = [f.at(x, y, -depth+.9) for x, y, g in row]
        self.face('steel', floor)
        self.mass('steel', [p-f.n*depth*.08 for p in floor])
        g, field = self.along(f, row)
        dressing.trench(self, g, field, depth, 1.25*plant((.5, .5, .5), self.rng), style, '%s/trench/%.0f/%.0f/%.0f' % (self.seed, *f.at(*row[0][:2])))

    def levels(self, pitch, lo, hi, channels=None):
        """Strake boundaries shared by every face of a hull, or those of
        channels at given heights."""
        if channels:
            rows = sorted(channels)
            cuts = [y for row in rows for y in row]
            # Joints in the armour between two channels.
            r = random.Random('%s/joints/%s' % (self.seed, rows))
            ends = [(lo, rows[0][0])]+[(a[1], b[0]) for a, b in zip(rows, rows[1:])]+[(rows[-1][1], hi)]
            for i, (a, b) in enumerate(ends):
                y = a if i else b
                while b-a > 34:
                    step = r.choice((9, 17, 24, 31))
                    y += step if i else -step
                    if not a+7 < y < b-7: break
                    cuts.append(y)
            return sorted(y for y in cuts if lo+4 < y < hi-4)
        if pitch not in self.runs:
            r = random.Random('%s/strakes/%.1f' % (self.seed, pitch))
            rows, y = [], -70*pitch
            while y < 70*pitch:
                rows.append(y)
                y += pitch*r.choice((1, 1.35, .42, 1, .8, 1.35, .42))
            self.runs[pitch] = rows
        return [y for y in self.runs[pitch] if lo+pitch*.3 < y < hi-pitch*.3]

    def strakes(self, f, poly, style):
        """Plating runs level on walls and fore and aft on decks, so a joint
        carries on around a corner. Butts are staggered between runs."""
        r, gap, pitch = self.rng, style['gap'], style['course']
        last = None
        a, b, base = (0, f.y.y, f.o.y) if f.y.y > .3 else (f.x.x, f.y.x, f.o.x)
        m = hypot(a, b)
        a, b, base = a/m, b/m, base/m
        side = [a*x+b*y+base for x, y, g in poly]
        rest = poly
        channels = style.get('channels')
        for w in self.levels(pitch, min(side)*m, max(side)*m, channels)+[None]:
            row = rest
            if w is not None: row, rest = clip(row, a, b, w/m-base, gap*.7), clip(row, -a, -b, base-w/m, gap*.7)
            sunk = style.get('works') and None not in (w, last) and ((last, w) in channels if channels else w-last < pitch*.5)
            last = w
            if len(row) < 3: continue
            if sunk:
                yield row, [], None, 0, True
                continue
            whole = row
            run = [b*x-a*y for x, y, g in row]
            s0, s1 = min(run), max(run)
            n = max(1, round((s1-s0)/(style['size']*r.uniform(1.1, 2.2))))
            cells = []
            for i in range(1, n):
                t = s0+(s1-s0)*(i+r.uniform(-.28, .28))/n
                cell, row = clip(row, b, -a, t, gap*.35), clip(row, -b, a, -t, gap*.35)
                if len(cell) > 2: cells.append(cell)
                if len(row) < 3: break
            if len(row) > 2: cells.append(row)
            accent, k = style.get('accent'), r.random()
            coat = style['coat']
            if accent and k < .1: coat = accent
            elif accent and k < .3: coat = self.tone(coat, 1.3 if k < .2 else .78)[:3]+(0,)
            yield whole, cells, coat, r.choice((0, 0, 0, 0, 1, -1))*style['rise'], False

    def sheet(self, f, q, style, coat, rise, gain):
        """One heavy sheet, split again by shallow seams that resolve up close."""
        if self.buried(f, q): return
        r, fine = self.rng, style.get('fine', 0)
        # A joint is narrower than it is deep: its walls are never seen. A
        # plate that stands over its neighbours shows them.
        depth, lip = style['depth'], style['lip']
        wall = self.tone(coat, gain*.7) if rise > .9 else None
        for q in self.cutout(f, q, style, rise) if r.random() < style.get('open', 0) else [q]:
            x0, x1, y0, y1 = bounds(q)
            if not fine or min(x1-x0, y1-y0) < fine*1.3:
                flat = self.plate(f, q, rise, depth, lip, self.tone(coat, gain), wall, style.get('grid', 0), far=True)
                if self.prints and flat: self.mark(f, flat, rise)
                continue
            step = style.get('step', min(.5, .16+fine*.011))
            core = self.plate(f, q, rise-step, depth, lip, self.tone(coat, gain*.86), wall)
            if not core: continue
            self.mass(self.tone(coat, gain), [f.at(x, y, rise-step*1.5) for x, y, g in core])
            field = [(x, y, .02) for x, y, g in core]
            for t in self.seams(field, fine, style.get('slit', step*.7)):
                level = rise+r.choice((0, 0, 0, 0, .3, -.3))*step
                flat = self.plate(f, t, level, 0, style.get('ease', step*.32), self.tone(coat, gain*r.uniform(.988, 1.01)), None, style.get('grid', 0))
                if self.prints and flat: self.mark(f, flat, level)
            if r.random() < style.get('fit', .5):
                with self.on('fine'): self.fittings(f, core, rise, self.tone(coat, gain*.82))

    def cutout(self, f, q, style, rise):
        """Crew windows or a louvred intake let into a sheet. Returns the
        rest of the sheet, without a joint."""
        r, scale = self.rng, style.get('storeys', 1)
        x0, x1, y0, y1 = bounds(q)
        deep = style['depth']*.8
        floors = self.rows(f, rise-deep, y0+(y1-y0)*.22, y1-(y1-y0)*.2) if f.y.y > .3 else []
        if len(floors) <= scale: return [q]
        i = r.randrange(len(floors)-scale)
        c, d = floors[i], floors[i+scale]
        w = (x1-x0)*r.uniform(.5, .86)
        a = x0+(x1-x0-w)*r.uniform(.2, .8)
        b = a+w
        for _ in range(4):
            if all(m*x+n*y < e-scale*2 for m, n, e, l in edges(q) for x in (a, b) for y in (c, d)): break
            a, b = a+(b-a)*.12, b-(b-a)*.12
        else: return [q]
        if b-a < 16*scale: return [q]
        lit = r.random() < style.get('lit', .72)
        warm = r.random() < style.get('warm', .5)
        self.pocket(f, a, b, c, d, rise, rise-deep, 'steel', ('atrium' if warm else 'office') if lit else 'basalt')
        self.block(f, a-.3*scale, b+.3*scale, d, d+.5*scale, rise-.2, rise+.55*scale, self.tone(style['coat'], .9), 'steel', .1*scale)
        if not lit:
            n = 4 if scale < 2 else 6
            for k in range(n):
                y = c+(d-c)*(k+.5)/n
                self.block(f, a, b, y-(d-c)/n*.3, y+(d-c)/n*.3, rise-deep, rise-deep*.25, 'slate', 'steel')
        return around(q, a, b, c, d, 0)

    def lengths(self, poly, size, gap):
        """Cut a long casting into unequal lengths."""
        x0, x1, *_ = bounds(poly)
        n = max(1, round((x1-x0)/size))
        out, x = [], x0
        for i in range(n-1):
            x = x0+(x1-x0)*(i+1+self.rng.uniform(-.24, .24))/n
            left, poly = clip(poly, 1, 0, x, gap/2), clip(poly, -1, 0, -x, gap/2)
            if len(left) > 2: out.append(left)
            if len(poly) < 3: return out
        return out+[poly]

    def buried(self, f, poly):
        """Skip sheets lost inside a neighbouring block."""
        points = [f.at(x, y) for x, y, g in poly]
        return any(b is not self.block_now and all(b.inside(p) for p in points) for b in self.blocks)

    # ---- occupied decks --------------------------------------------------
    def rows(self, f, z, y0, y1):
        """Local heights of the window transoms, which follow the finish UVs."""
        up = f.n.cross(UP.cross(f.n).normalized())
        if abs(f.y.dot(up)) < .3: up = f.y
        a, k = f.at(0, 0, z).dot(up), f.y.dot(up)
        return [((m*STOREY)-a)/k for m in range(ceil((a+y0*k)/STOREY), floor((a+y1*k)/STOREY)+1)]

    def city(self, f, poly, style):
        """Stacked decks behind an opening in the armour."""
        seed = '%s/%.0f/%.0f/%.0f' % (self.seed, *f.at(poly[0][0], poly[0][1]))
        r = random.Random(seed)
        deep, warm, trim = style['recess'], style.get('warm', .5), style.get('trim', 'pearl')
        glow = style.get('glow', 1.)
        x0, x1, y0, y1 = bounds(poly)
        x0, x1 = x0-.6, x1+.6
        floors = self.rows(f, -deep, y0+1.5, y1-1.5)
        every = style.get('decks', 4)
        decks = [y for i, y in enumerate(floors) if i % every == style.get('phase', 1) % every]
        levels = [y0-.6]+decks+[y1+.6]
        lo, hi = style.get('bay', (24, 56))
        posts = [x0]
        while posts[-1] < x1-lo: posts.append(posts[-1]+r.uniform(lo, hi))
        if len(posts) > 2 and x1-posts[-1] < lo*.6: posts.pop()
        posts = [p for p in posts if p < x1-1]+[x1]
        reach = style.get('walk', deep*.62)
        self.mass('seam', [f.at(x, y, -deep-14) for x, y in ((x0-9, y0-9), (x1+9, y0-9), (x1+9, y1+9), (x0-9, y1+9))])
        for s, (ya, yb) in enumerate(zip(levels, levels[1:])):
            if yb-ya < 1.5: continue
            for b, (xa, xb) in enumerate(zip(posts, posts[1:])):
                self.unit(f, xa, xb, ya, yb, style, floors, random.Random('%s/%d/%d' % (seed, s, b)))
            n = max(1, round((x1-x0)/46)) if style.get('lift', 1) else 0
            for i in range(n):
                self.lamp(f.at(x0+(x1-x0)*(i+.5)/n, yb-1.2, -deep*.55), (0, -1, 0), .62*glow, 46, -1.1)
        for x in posts[1:-1]:
            wide = r.choice((1.3, 1.3, 1.8, 3.4))
            out = -deep+reach+r.uniform(.5, 3)
            self.block(f, x-wide, x+wide, y0-1, y1+1, -deep-1, out, 'alloy' if wide > 3 else 'slate', 'steel', .3)
            if wide > 3: self.block(f, x-.5, x+.5, y0+4, y1-4, out-1, out+.12, 'office', 'steel')
        for y in decks:
            self.bar(f, x0, x1, y-.75, y+.35, -deep-1, -deep+reach, trim)
            with self.on('fine'):
                if style.get('rails', True): self.railing(f, x0+1, x1-1, y+.35, -deep+reach-.5, style)
                z = -deep+reach+.06
                for i in range(int((x1-x0)/11)):
                    if r.random() < .28: continue
                    x = x0+(i+.5)*11
                    self.face('white' if warm < .5 else 'gold', [f.at(a, b, z) for a, b in ((x-.8, y-.52), (x+.8, y-.52), (x+.8, y-.28), (x-.8, y-.28))])

    def calm(self, f, poly, style):
        """The quiet kind of `city`: a few long lit decks between blank walls."""
        from gatefront import decks
        decks(self, f, poly, style)

    def unit(self, f, xa, xb, ya, yb, style, floors, r):
        """One bay between two posts and two decks."""
        deep, warm, glow = style['recess'], style.get('warm', .5), style.get('glow', 1.)
        def lit():
            if r.random() < warm: return 'atrium' if r.random() < .6 else 'hotel'
            return 'glass' if r.random() < .55 else 'office'
        def glass(a, b, c, d, z, ledges=True):
            self.mass(lit(), [f.at(x, y, z) for x, y in ((a, c), (b, c), (b, d), (a, d))])
            if not (ledges and style.get('ledges', True)): return
            with self.on('fine'):
                for y in floors:
                    if c+1 < y < d-1: self.bar(f, a, b, y-.22, y+.22, z-.4, z+r.choice((.7, .7, 1.4)), 'slate')
        kind = r.random()
        if kind < .36 or yb-ya < 9: glass(xa, xb, ya, yb, -deep)
        elif kind < .64:
            # A suite built out over the walk.
            glass(xa, xb, ya, yb, -deep)
            out = r.uniform(.2, .5)*deep
            a, b = xa+(xb-xa)*r.uniform(0, .3), xb-(xb-xa)*r.uniform(0, .3)
            self.block(f, a, b, ya+1, yb-.6, -deep, -deep+out-.5, 'slate', 'steel')
            glass(a+.9, b-.9, ya+1.8, yb-1.6, -deep+out)
            self.block(f, a-.5, b+.5, yb-1.7, yb-.5, -deep, -deep+out+1.3, style.get('trim', 'pearl'), 'steel', .2)
            self.block(f, a-.5, b+.5, ya+.9, ya+1.9, -deep, -deep+out+.7, 'alloy', 'steel', .15)
        elif kind < .78:
            # Closed store with one glazed strip.
            tone = r.choice(('slate', 'alloy', 'blue'))
            for q in self.divide(rect(xa, xb, ya, yb, .2), 18, .4): self.plate(f, q, -deep+1.4, deep+1, .16, tone, 'seam')
            m = [y for y in floors if ya+3 < y < yb-7]
            if m:
                k = r.choice(m)
                glass(xa+3, xb-3, k, k+STOREY, -deep+1.6, False)
        elif kind < .9:
            # Loading loggia: the far wall is lit, not the edge.
            self.pocket(f, xa+1, xb-1, ya+.6, yb-.6, -deep, -deep-12, 'steel', 'slate')
            m = yb-(yb-ya)*.3
            self.block(f, xa+4, xb-4, m, m+.7, -deep-11.9, -deep-11.2, 'gold' if warm > .3 else 'white', 'steel')
            self.lamp(f.at((xa+xb)/2, (ya+yb)/2, -deep-6), -f.normal(), .5*glow, 34, -1.1)
            n = max(2, round((xb-xa)/9))
            for i in range(1, n):
                x = xa+(xb-xa)*i/n
                self.bar(f, x-.4, x+.4, ya+.6, yb-.6, -deep-.9, -deep-.1, 'alloy', upright=True)
        else:
            self.pocket(f, xa+1, xb-1, ya+.6, yb-.6, -deep, -deep-3, 'basalt', 'steel')
            n = max(3, int((yb-ya)/1.5))
            for i in range(n):
                y = ya+1+(yb-ya-2)*(i+.5)/n
                self.bar(f, xa+1.4, xb-1.4, y-.35, y+.35, -deep-2.6, -deep-.4, 'slate' if i % 4 else 'alloy')

    def strip(self, f, poly, style):
        """The same decks for hulls kilometres long: glazing by the bay, one
        slab every few storeys and the lights under it."""
        r = random.Random('%s/strip/%.0f/%.0f/%.0f' % (self.seed, *f.at(poly[0][0], poly[0][1])))
        deep, warm = style['recess'], style.get('warm', .5)
        x0, x1, y0, y1 = bounds(poly)
        decks = self.rows(f, -deep, y0+6, y1-6)[::style.get('decks', 8)]
        lo, hi = style.get('bay', (90, 180))
        posts = [x0]
        while posts[-1] < x1-hi*.6: posts.append(posts[-1]+r.uniform(lo, hi))
        posts = [p for p in posts if p < x1-lo*.4]+[x1]
        reach = style.get('walk', deep*.5)
        self.mass('seam', [f.at(x, y, -deep-40) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))])
        for ya, yb in zip([y0]+decks, decks+[y1]):
            mood = r.random() < warm
            for xa, xb in zip(posts, posts[1:]):
                k = r.random()
                if k < .74:
                    coat = ('atrium' if r.random() < .6 else 'hotel') if mood != (r.random() < .09) else 'glass' if r.random() < .55 else 'office'
                    self.mass(coat, [f.at(x, y, -deep) for x, y in ((xa, ya), (xb, ya), (xb, yb), (xa, yb))])
                elif k < .9:
                    self.block(f, xa, xb, ya, yb, -deep, -deep+reach*r.uniform(.15, .5), r.choice(('slate', 'alloy', 'blue')), 'steel')
                    m = (ya+yb)/2
                    if yb-ya > 14: self.face('office', [f.at(x, y, -deep+reach*.5+.4) for x, y in ((xa+8, m), (xb-8, m), (xb-8, m+STOREY), (xa+8, m+STOREY))])
                else:
                    self.pocket(f, xa, xb, ya, yb, -deep, -deep-30, 'steel', 'slate')
                    m = yb-(yb-ya)*.3
                    self.face('gold' if warm > .3 else 'white', [f.at(x, y, -deep-29.5) for x, y in ((xa+6, m), (xb-6, m), (xb-6, m+1.6), (xa+6, m+1.6))])
        for y in decks:
            self.bar(f, x0, x1, y-1.6, y+.8, -deep-1, -deep+reach, style.get('trim', 'pearl'))
            for xa, xb in zip(posts, posts[1:]):
                if r.random() < .6: self.face('gold' if r.random() < warm else 'white', [f.at(x, z, -deep+reach+.1) for x, z in ((xa+3, y-1.1), (xb-3, y-1.1), (xb-3, y-.5), (xa+3, y-.5))])
        for x in posts[1:-1]:
            w = r.choice((3, 3, 5, 9))
            self.bar(f, x-w, x+w, y0, y1, -deep-1, -deep+reach+r.uniform(2, 9), 'alloy' if w > 5 else 'slate', upright=True)

    def pocket(self, f, xa, xb, ya, yb, z, back, wall, end):
        q = [(xa, ya), (xb, ya), (xb, yb), (xa, yb)]
        hi, lo = ([f.at(x, y, k) for x, y in q] for k in (z, back))
        for i in range(4):
            j = (i+1) % 4
            self.face(wall, [hi[i], hi[j], lo[j], lo[i]])
        self.face(end, lo)

    def stencil(self, f, text, x, y, h, coat):
        """Hull lettering cut from thin sheet, on a 5 x 7 grid. x is the left edge."""
        k = h/7
        for c in text:
            for shape in GLYPHS.get(c, ()):
                self.plate(f, [(x+a*k, y+b*k, .01) for a, b in shape], .32, .4, .05, coat, 'steel')
            x += (6.1 if c in GLYPHS else 3)*k
        return x

    def inscription(self, f, text, y, h, coat, depth=2.2, gap=.5):
        """Raised characters centred on a face. Noto Sans CJK ships with
        Blender under the Open Font License."""
        import bpy
        curve = bpy.data.curves.new('Inscription', 'FONT')
        curve.font = bpy.data.fonts.load(bpy.utils.system_resource('DATAFILES')+'/fonts/Noto Sans CJK Regular.woff2', check_existing=True)
        curve.body, curve.align_x, curve.align_y = text, 'CENTER', 'CENTER'
        curve.space_character = 1+gap
        curve.resolution_u = 3
        curve.offset, curve.extrude, curve.bevel_depth = .006, depth/h*.5, .006
        ob = bpy.data.objects.new('Inscription', curve)
        bpy.context.scene.collection.objects.link(ob)
        mesh = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        x = sum(v.co.x for v in mesh.vertices)/len(mesh.vertices)
        for p in mesh.polygons:
            if p.normal.z < -.9: continue
            self.face(coat, [f.at((mesh.vertices[i].co.x-x)*h, y+mesh.vertices[i].co.y*h, mesh.vertices[i].co.z*h+depth*.5) for i in p.vertices])
        bpy.data.objects.remove(ob)

    def sign(self, f, x, y, w, h, row, z=.4):
        """Lettering from the shared atlas."""
        self.charts[self.layer][len(self.faces)] = ((0, 0), (1, 0), (1, 1), (0, 1))
        self.faces.append(((1, 1, 1, 4+row), [f.at(x+i*w/2, y+j*h/2, z) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]))

    def berth(self, f, poly, style):
        """Lit shuttle bay with a parked tender for scale."""
        x0, x1, y0, y1 = bounds(poly)
        deep, w, h = style['recess'], x1-x0, y1-y0
        self.pocket(f, x0, x1, y0, y1, 0, -deep, 'steel', 'slate')
        for k in range(3):
            z = -deep*(k+.5)/3
            for u in (.24, .76):
                self.block(f, x0+w*(u-.14), x0+w*(u+.14), y1-1.1, y1-.5, z-.6, z+.6, style.get('lamp', 'white'), 'steel')
            self.lamp(f.at((x0+x1)/2, y1-h*.35, z), -f.normal(), 1.1, max(w, h)*.95, -1.1)
            for x in (x0, x1): self.block(f, x-.9, x+.9, y0, y1, z-1.2, z+1.2, 'alloy', 'steel', .2)
        self.block(f, x0+w*.08, x1-w*.08, y0+h*.12, y1-h*.2, -deep, -deep+1.4, 'alloy', 'steel', .4)
        for u in (.3, .7): self.block(f, x0+w*u-.5, x0+w*u+.5, y0+.05, y0+.3, -deep+3, -1, 'amber', 'steel')

    def field(self, f, poly, style):
        """Recessed bank of radiator blades or collector panels."""
        x0, x1, y0, y1 = bounds(poly)
        deep = style['recess']
        self.mass('blue' if style.get('cells') else 'steel', [f.at(x, y, -deep) for x, y in ((x0-9, y0-9), (x1+9, y0-9), (x1+9, y1+9), (x0-9, y1+9))])
        if style.get('cells'):
            nx, ny = max(1, round((x1-x0)/150)), max(1, round((y1-y0)/92))
            w, h = (x1-x0)/nx, (y1-y0)/ny
            for i in range(nx):
                for j in range(ny):
                    a, b = x0+i*w, y0+j*h
                    self.block(f, a+4, a+w-4, b+4, b+h-4, -deep, -deep+11, 'cells', 'slate', 2)
            for i in range(1, nx): self.bar(f, x0+i*w-1.6, x0+i*w+1.6, y0, y1, -deep, -deep+15, 'alloy', upright=True)
        else:
            n = round((x1-x0)/26)
            for i in range(n):
                x = x0+(x1-x0)*(i+.5)/n
                self.bar(f, x-3.4, x+3.4, y0, y1, -deep, 5, 'slate' if i % 6 else 'alloy', upright=True)
            for u in (.25, .5, .75):
                y = y0+(y1-y0)*u
                self.bar(f, x0, x1, y-5, y+5, -deep, 9, MID)

    def railing(self, f, x0, x1, y, z, style):
        """1.1 m guard: the only thing here sized for a hand."""
        n = max(2, round((x1-x0)/style.get('post', 3.4)))
        for h in (.55, 1.1): self.bar(f, x0, x1, y+h-.05, y+h+.05, z-.05, z+.05, 'alloy')
        for i in range(n+1):
            x = x0+(x1-x0)*i/n
            self.bar(f, x-.06, x+.06, y, y+1.08, z-.06, z+.06, 'alloy', upright=True)

    # ---- service trench --------------------------------------------------
    def trench(self, f, poly, style):
        """Trunk pipes, frames and walk lights along local y."""
        r = random.Random('%s/trench/%.0f/%.0f/%.0f' % (self.seed, *f.at(poly[0][0], poly[0][1])))
        deep = style['recess']
        x0, x1, y0, y1 = bounds(poly)
        w = x1-x0
        self.face('basalt', [f.at(x, y, -deep) for x, y in ((x0-3, y0-4), (x1+3, y0-4), (x1+3, y1+4), (x0-3, y1+4))])
        for u, d, coat in style.get('lanes', ((.2, .1, 'slate'), (.42, .17, 'alloy'), (.62, .07, 'copper'), (.8, .12, 'slate'))):
            d *= w
            x, z = x0+u*w, -deep+d*.62
            self.tube([f.at(x, y0-3, z), f.at(x, y1+3, z)], d, coat, 10)
            with self.on('fine'):
                for i in range(int((y1-y0)/15)):
                    y = y0+7+i*15+r.uniform(-1, 1)
                    self.tube([f.at(x, y-.4, z), f.at(x, y+.4, z)], d*1.16, 'steel', 10)
        n = max(1, round((y1-y0)/46))
        for i in range(n):
            y = y0+(y1-y0)*(i+.5)/n
            self.block(f, x0-1, x1+1, y-1.5, y+1.5, -deep*.52, -deep*.2, 'alloy', 'steel', .3)
            self.lamp(f.at(x0+w*.5, y-5, -deep*.25), -f.normal(), .5*style.get('glow', 1), max(20, w*1.6))
            for s in (.12, .88): self.block(f, x0+s*w-.9, x0+s*w+.9, y-2.6, y-1.7, -deep*.5, -deep*.36, 'white', 'steel')


class Block:
    """Convex solid. `planes` maps a name to (normal, point, style)."""
    def __init__(self, shop, planes, chamfer=6., edge=None, sharp=()):
        self.shop = shop
        self.planes = [(k, Vector(n).normalized(), Vector(n).normalized().dot(Vector(p)), s) for k, (n, p, s) in planes.items()]
        self.openings = {}
        shop.blocks.append(self)
        raw = self.faces()
        cuts = []
        for i, (name, n, d, style) in enumerate(self.planes):
            f, poly = raw[i]
            for p, q in zip(poly, poly[1:]+poly[:1]):
                j = int(p[2])
                if j <= i: continue
                other, m = self.planes[j][0], self.planes[j][1]
                if n.dot(m) > .97 or name in sharp or other in sharp: continue
                c = chamfer((name, other)) if callable(chamfer) else chamfer
                if not c: continue
                a, b = f.at(p[0], p[1]), f.at(q[0], q[1])
                inward = n.cross((b-a).normalized())
                bevel = (n+m).normalized()
                look = edge or style or self.planes[j][3]
                cuts.append(('edge', bevel, bevel.dot(a+inward*c), look and dict(look, bar=look.get('edge', look['size']*.9), fine=0, open=0)))
        self.planes += cuts
        self.sides = {k: i for i, (k, *_) in reversed(list(enumerate(self.planes)))}

    def inside(self, p, margin=.6):
        return all(n.dot(p) < d-margin for k, n, d, s in self.planes)

    def faces(self, inset=0.):
        """Outline of every face, each edge tagged with its neighbour."""
        out = []
        for i, (name, n, d, style) in enumerate(self.planes):
            f = Sheet(n, n*d)
            poly = [(-FAR, -FAR, -1), (FAR, -FAR, -1), (FAR, FAR, -1), (-FAR, FAR, -1)]
            o = f.at(0, 0, -inset)
            for j, (k, m, e, t) in enumerate(self.planes):
                if j == i or len(poly) < 3: continue
                a, b, c = m.dot(f.x), m.dot(f.y), e-inset-m.dot(o)
                if hypot(a, b) < 1e-5:
                    if c < 0: poly = []
                    continue
                poly = clip(poly, a, b, c, j)
            out.append((f, poly if len(poly) > 2 else []))
        return out

    def at(self, name, u, y):
        """World point on a face: fraction across it at a given height."""
        name, n, d, style = self.planes[self.sides[name]]
        f, poly = self.faces()[self.sides[name]]
        v = (y-f.o.y)/f.y.y
        x0, x1, *_ = bounds(clip(clip(poly, 0, 1, v+.5, 0), 0, -1, .5-v, 0))
        return f.at(x0+(x1-x0)*u, v)

    def open(self, name, a, b, style, frame=4.):
        """Opening between two world points on a face, lower left to upper
        right. Without a style the sheets are left out where nothing shows."""
        self.openings.setdefault(name, []).append((a, b, style, frame))

    def build(self):
        shop = self.shop
        shop.block_now = self
        outer = self.faces()
        for i, (name, n, d, style) in enumerate(self.planes):
            f, poly = outer[i]
            if not style or not poly: continue
            if style.get('plain'):
                shop.mass(style['coat'], [f.at(x, y) for x, y, g in poly])
                continue
            gap, depth = style['gap'], style['depth']
            field = [[(x, y, gap/2) for x, y, g in poly]]
            bed = [self.bed(i, depth)]
            for a, b, look, frame in self.openings.get(name, ()):
                (x0, y0), (x1, y1) = f.local(a), f.local(b)
                x0, x1, y0, y1 = min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)
                hole = (x0-frame, x1+frame, y0-frame, y1+frame)
                field = [q for p in field for q in around(p, *hole, gap/2)]
                bed = [q for p in bed for q in around(p, *hole, 1)]
                if not look: continue
                self.casing(f, x0, x1, y0, y1, frame, look, style)
                getattr(shop, look['kind'])(f, rect(x0, x1, y0, y1), look)
            for q in bed:
                if not q or shop.buried(f, q): continue
                shop.face('seam', [f.at(x, y, -depth) for x, y, g in q])
                shop.mass(style['coat'], [f.at(x, y, -depth*1.12) for x, y, g in q])
            for q in field: shop.armour(f, q, style)
        shop.block_now = None

    def bed(self, i, depth):
        name, n, d, style = self.planes[i]
        f = Sheet(n, n*d)
        poly = [(-FAR, -FAR, 1), (FAR, -FAR, 1), (FAR, FAR, 1), (-FAR, FAR, 1)]
        o = f.at(0, 0, -depth)
        for j, (k, m, e, t) in enumerate(self.planes):
            if j == i or len(poly) < 3: continue
            a, b, c = m.dot(f.x), m.dot(f.y), e-min(depth, t['depth'] if t else depth)-m.dot(o)
            if hypot(a, b) > 1e-5: poly = clip(poly, a, b, c, 1)
        return poly if len(poly) > 2 else []

    def casing(self, f, x0, x1, y0, y1, w, look, style):
        """Four mitred frame sections around an opening."""
        shop, g = self.shop, .12
        a, b, c, d = x0-w, x1+w, y0-w, y1+w
        coat, rise = look.get('cast', style['coat']), look.get('proud', .8)
        deep = look['recess']+1
        for loop in ([(a, c), (b, c), (x1, y0), (x0, y0)], [(b, c), (b, d), (x1, y1), (x1, y0)],
                     [(b, d), (a, d), (x0, y1), (x1, y1)], [(a, d), (a, c), (x0, y0), (x0, y1)]):
            shop.plate(f, [(x, y, g) for x, y in loop], rise, deep, min(.5, w*.14), shop.tone(coat), 'steel')


def around(poly, x0, x1, y0, y1, g):
    """What is left of a region once a rectangle has been taken out."""
    out = []
    left, rest = clip(poly, 1, 0, x0, g), clip(poly, -1, 0, -x0, g)
    if len(left) > 2: out.append(left)
    if len(rest) < 3: return out
    right, rest = clip(rest, -1, 0, -x1, g), clip(rest, 1, 0, x1, g)
    if len(right) > 2: out.append(right)
    if len(rest) < 3: return out
    for p in (clip(rest, 0, 1, y0, g), clip(rest, 0, -1, -y1, g)):
        if len(p) > 2: out.append(p)
    return out


def prism(shop, plan, y, top, bottom, lean, style, **kw):
    """Block from (x, z) corners given at height y. Side i runs from corner i
    to the next and leans back by lean[i] degrees. `top` and `bottom` are
    heights or (normal, point)."""
    n = len(plan)
    turned = 1 if sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(plan, plan[1:]+plan[:1])) > 0 else -1
    look = lambda k: style.get(k, style.get('*'))
    flat = lambda q, sign: q if isinstance(q, tuple) else ((0, sign, 0), (0, q, 0))
    planes = {'top': (*flat(top, 1), look('top')), 'bottom': (*flat(bottom, -1), look('bottom'))}
    for i, (p, q) in enumerate(zip(plan, plan[1:]+plan[:1])):
        out = Vector((q[1]-p[1], 0, p[0]-q[0])).normalized()*turned
        a = radians(lean[i] if isinstance(lean, (list, tuple)) else lean)
        planes[i] = (out*cos(a)+UP*sin(a), (p[0], y, p[1]), look(i))
    return Block(shop, planes, **kw)
