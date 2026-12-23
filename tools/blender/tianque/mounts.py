"""Set the repeated bays and the small works down on the finished hull.

Every seat is found by casting onto the real plating of this build. Internal
webs and faces buried under another plate are rejected here, before the
catalogue is streamed. Station metres, Y up.
"""
import math
import random
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
import districts
from armour import Sheet, Shop, area, bounds, bright, clip, edges, shrink
from causeway import arteries
from dressing import CLAD, PATCH, SIZE, dress, reach
from kit import INDEX, PARTS, TALL
from layout import Yard, sides
from plating import BUSY, QUIET
from rays import Rays
from transfer import loop

FRAMES = ('Equator', 'Residence', 'Works', 'Passenger', 'Capital', 'Freight', 'Spindle')
BERTHS = ('Passenger', 'Capital', 'Freight')
GLAZED = {'glass', 'atrium', 'cells', 'ice', 'gold', 'strobe', 'hot', 'white', 'office', 'hotel'}


def keep(out, name, xyz, sizes, finish, palette):
    """Remember the polygons of an assembly and the paint on each."""
    base = name.partition('_')[0]
    if base in ('Train',) or base.startswith('Leaf'): return
    names, table = zip(*palette['P'].items())
    # Fitted paint and glazing carry their own finish codes.
    code = np.where(finish[:, 3] <= -22, 0, np.where((finish[:, 3] > 1) & (finish[:, 3] < 1.3), 1, finish[:, 3]))
    look = np.argmin(((finish[:, None, :3]-np.array(table, 'f')[None, :, :3])**2).sum(2), axis=1)
    lit = np.array([n in GLAZED for n in names])[look] | (code != 0)
    xyz = np.array(xyz, 'f')
    if base in ('A01', 'B01'):
        bay = palette[base]
        c, s = math.cos(bay['yaw']), math.sin(bay['yaw'])
        xyz = (xyz+np.array([0, bay['y'], bay['z']], 'f'))@np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], 'f').T
    np.savez(out/(name+'.poly.npz'), xyz=xyz, sizes=np.array(sizes, 'i'), paint=finish[:, :3], lit=lit)


class Hull:
    """Polygons of one assembly, both layers."""
    def __init__(self, out, name):
        self.name = name
        self.xyz, self.sizes, self.paint, self.lit = [], [], [], []
        for layer in ('_Shell', '_Trim'):
            with np.load(out/(name+layer+'.poly.npz')) as f:
                for k in ('xyz', 'sizes', 'paint', 'lit'): getattr(self, k).append(f[k])
        for k in ('xyz', 'sizes', 'paint', 'lit'): setattr(self, k, np.concatenate(getattr(self, k)))
        self.start = np.cumsum(self.sizes)-self.sizes

    def triangles(self):
        """Fans, and the polygon of each."""
        rows, face = [], []
        for q in np.unique(self.sizes):
            ids = np.nonzero(self.sizes == q)[0]
            a = self.start[ids]
            for i in range(1, q-1):
                rows.append(np.stack([a, a+i, a+i+1], axis=1))
                face.append(ids)
        return np.concatenate(rows), np.concatenate(face)

    def broad(self, least):
        """Large flat polygons: outline, unit normal, area, paint."""
        t, face = self.triangles()
        a, b, c = (self.xyz[t[:, i]].astype('d') for i in range(3))
        n = np.stack([np.bincount(face, v, len(self.sizes)) for v in np.cross(b-a, c-a).T], axis=1)
        size = np.linalg.norm(n, axis=1)
        for i in np.nonzero((size*.5 >= least) & (self.sizes > 3) & ~self.lit)[0]:
            a, q = self.start[i], self.sizes[i]
            yield [Vector(v) for v in self.xyz[a:a+q].tolist()], Vector(n[i]/size[i]), size[i]*.5, self.paint[i]


def tree_of(hulls):
    points, tris, lit, n = [], [], [], 0
    for h in hulls:
        t, face = h.triangles()
        points.append(h.xyz)
        tris.append(t+n)
        lit.append(h.lit[face])
        n += len(h.xyz)
    points, tris, lit = map(np.concatenate, (points, tris, lit))
    return points, tris, lit


def grow(points, tris):
    return BVHTree.FromPolygons(points.tolist(), tris.tolist(), all_triangles=True)


def rings(order=random.Random):
    """Control points match layout.orbital_band. The shoulders of the express
    line follow the outside of each span by exact chord length."""
    mounts = []
    for r, y, w, h, rot in [(34800, 0, 3610, 2230, 0), (23800, 17800, 2670, 1460, 1), (28600, -16600, 1840, 1720, 0), (13100, -29700, 1150, 770, 0)]:
        edge = r+w*.338
        scale = w/3200
        count = round(math.tau*edge/(1024*scale))
        # Each radial interchange serves a run of low service decks,
        # interrupted by a transfer hall or an observation tower. Keep the
        # tall terminals separated; do not loop a fixed kit sequence.
        def frontage(n, level):
            route = random.Random(f'tianque/{r}/{level}/frontage')
            span = [0]
            while len(span) < n:
                span.extend([3]*route.randint(1, 4))
                span.append(route.choice((0, 0, 2) if level == 'rim' else (0, 2, 2)))
                if route.random() < .54: span.append(3)
                span.append(route.choice((0, 1, 2)))
            if span[n-1] != 3: span[n-1] = 3
            return span
        order = frontage(count, 'roof')
        for i in range(count):
            t = math.tau*i/count
            si, co = math.sin(t), math.cos(t)
            sx = 2*edge*math.sin(math.pi/count)/1000
            mounts.append([8+order[i], rot, sx*co, 0, -sx*si, 0, h/2020, 0, scale*si, 0, scale*co, si*edge, y+h*.378, co*edge])
        # Outboard passenger concourse on the rim's lower flange, which
        # continues across service gaps in the upper shell.
        radius = 37636 if r == 34800 else r+w*.573
        height = -170 if r == 34800 else y-h*.16
        size = .69 if r == 34800 else h/1850
        n = round(math.tau*radius/(1020*size))
        along = 2*radius*math.sin(math.pi/n)/1000
        order = frontage(n, 'rim')
        for i in range(n):
            t = math.tau*i/n
            si, co = math.sin(t), math.cos(t)
            mounts.append([12+order[i], rot, -along*co, 0, along*si, size*si, 0, size*co, 0, size, 0, radius*si, height, radius*co])
    return mounts


def foundations(hull, mounts):
    """Bays over the broad faces of one assembly."""
    group = hull.name
    rnd = random.Random(group+'/districts/05')
    rotor = group == 'Residence'
    points, tris, lit = tree_of([hull])
    tree = grow(points, tris)
    start = len(mounts)
    for ring, n, size, _ in hull.broad(26600):
        o = sum(ring, Vector())/len(ring)
        # Tangent and co-tangent define an orthonormal, right-handed basis
        # even on the taper of the three transfer arms.
        u = max((r-ring[i-1] for i, r in enumerate(ring)), key=lambda v: v.length_squared)
        if u.length < 123: continue
        z = u.cross(n).normalized()
        u = n.cross(z).normalized()
        if not u.length: continue
        # Nothing stands on the collectors or in front of them.
        if group == 'Equator' and o.y < -900 and math.hypot(o.x, o.z) > 37600: continue
        us = [(v-o).dot(u) for v in ring]
        zs = [(v-o).dot(z) for v in ring]
        ux, uz = min(us), min(zs)
        w, h = max(us)-ux, max(zs)-uz
        if w < 177 or h < 49 or size < .47*w*h: continue
        if max(abs((v-o).dot(n)) for v in ring) > 45: continue
        long = w > 2700 and w > h*3
        # Put the continuous rail on a narrow ribbon of its own. Broad
        # panels retain areas of intact thermal blanket.
        nx = max(1, round(w/rnd.uniform(760, 1270)))
        nz = max(1, round(h/rnd.uniform(310, 590)))
        for j in range(nz):
            t = (j+.5)/nz
            v = uz+h*t
            across = []
            for i, y in enumerate(zs):
                if (zs[i-1] <= v < y) or (y <= v < zs[i-1]):
                    across.append(us[i-1]+(us[i]-us[i-1])*(v-zs[i-1])/(y-zs[i-1]))
            if len(across) < 2: continue
            left, right = min(across), max(across)
            length = (right-left)/nx
            if length < 145: continue
            deep = min(1.34, h/nz/321)
            if deep < .16: continue
            if nz > 2 and j % 2 == 1 and not long and rnd.random() < .54: continue
            direction = 1 if rnd.random() > .5 else -1
            route = rnd.choice([1, 3, 7, 0, 6])
            previous = None
            for i in range(nx):
                mid = left+(i+.5)*length
                spot = o+u*mid+z*v
                # Footing and the two ends of the guideway must land on
                # hull. Cast back to support curved shoulder panels.
                foot, normal, face, _ = tree.ray_cast(spot+n*38, -n, 80)
                if foot is None or normal.dot(n) < .94 or abs((foot-spot).dot(n)) > 16: continue
                if tree.ray_cast(foot+n*.58, n, 360)[0] is not None: continue
                sx = length/1000
                sz = deep
                sy = min(1.19, math.sqrt(sx*sz)*rnd.uniform(.73, 1.3))
                if not long:
                    sx *= rnd.uniform(.72, .982)
                    sz *= rnd.uniform(.54, .91)
                if min(sz, sx) < .13: continue
                if any(tree.ray_cast(foot+u*(s*476*sx)+n*24, -n, 54)[0] is None for s in sides): continue
                if not long and rnd.random() < .22: continue
                # Keep a continuous avenue clear of perpendicular rails.
                rad = math.hypot(foot.x, foot.z)
                if group in ('Equator', 'Residence', 'Works'):
                    # Leave the viaduct on each outer web clear.
                    if long and abs(n.y) < .22 and abs(n.x*foot.x+n.z*foot.z) < rad*.32: continue
                    if any(abs(rad-edge) < width and abs(foot.y-yy) < height for edge, yy, width, height in [
                        (37636, -170, 95, 170), (25330, 17566, 76, 151), (29654, -16875, 88, 182), (13759, -29823, 48, 85)]): continue
                    if any(abs(rad-edge) < width and abs(foot.y-yy) < height for edge, yy, width, height in [
                        (36020, 809, 446, 347), (24700, 18351, 327, 236), (29221, -15950, 269, 270), (13490, -29409, 131, 125)]): continue
                    if not long and n.y > .78 and rad > 12000 and rnd.random() < .45: continue
                if group == 'Spindle' and rnd.random() < .46: continue
                if max(abs(foot.x), abs(foot.z)) < 6000 and abs(foot.y) > 43200: continue
                if group in ('Capital', 'Passenger'):
                    a = 2*math.pi/3 if group == 'Capital' else 0
                    x = foot.x*math.cos(a)-foot.z*math.sin(a)
                    r = foot.x*math.sin(a)+foot.z*math.cos(a)
                    if r > 41800 and abs(x) < 1230: continue
                style = route if long and rnd.random() < .5 else rnd.randint(0, 7)
                if n.y < -.67: style = rnd.choice([0, 5, 6, 7])
                if w < 470 and h < 230: style = rnd.choice([0, 3, 6])
                # The rail stays continuous across kilometre bays, but long
                # uninterrupted lines of identical roofs give away the pitch.
                if long and style == previous: style = (6, 7, 5, 1, 6, 0, 3, 1)[style]
                previous = style
                # The source polygon may lie *behind* a collector. Check the
                # final seat and both ends of the guideway against the actual
                # triangle hit, not the source.
                if lit[face]: continue
                if n.y > .55 and rad > 11500:
                    def clear(point):
                        hit = tree.ray_cast(point+n*36, -n, 68)[2]
                        return hit is not None and not lit[hit]
                    if not all(clear(foot+u*(s*453*sx)+z*(t*103*sz)) for s in sides for t in sides): continue
                mounts.append([style, int(rotor), *(u*(sx*direction)), *(n*sy), *(z*(sz*direction)), *foot])
    print(group, len(mounts)-start, 'foundations', flush=True)


def largest(free, du, dz):
    """Largest open rectangle of a mask, in metres: area, i0, i1, j0, j1."""
    best, run = (0, 0, 0, 0, 0), np.zeros(free.shape[1], 'i')
    for i, row in enumerate(free):
        run = np.where(row, run+1, 0)
        if run.max()*(i+1) == 0: continue
        stack = []
        for j, h in enumerate([*run.tolist(), 0]):
            at = j
            while stack and stack[-1][1] >= h:
                at, k = stack.pop()
                size = k*du*(j-at)*dz
                if size > best[0]: best = (size, i+1-k, i+1, at, j)
            stack.append((at, h))
    return best


def skins(hull, mounts):
    """A second skin over the broad faces. What stands on a plate is found
    first and the bays fill the open rectangles around it."""
    points, tris, lit = tree_of([hull])
    start, rotor = len(mounts), int(hull.name == 'Residence')
    faces, at, up = [], [], []
    for ring, n, size, paint in hull.broad(58000):
        o = sum(ring, Vector())/len(ring)
        if hull.name == 'Equator' and o.y < -900 and math.hypot(o.x, o.z) > 37600: continue
        if paint[0] > paint[2]*1.8: continue  # copper mains
        if max(abs((v-o).dot(n)) for v in ring) > 1.6: continue
        u = max((v-ring[i-1] for i, v in enumerate(ring)), key=lambda v: v.length_squared).normalized()
        z = u.cross(n).normalized()
        us, zs = [(v-o).dot(u) for v in ring], [(v-o).dot(z) for v in ring]
        x0, y0, w, h = min(us)+5, min(zs)+5, max(us)-min(us)-10, max(zs)-min(zs)-10
        if min(w, h) < 110: continue
        nu, nz = max(4, round(w/60)), max(4, round(h/40))
        i, j = np.meshgrid(x0+w*(np.arange(nu)+.5)/nu, y0+h*(np.arange(nz)+.5)/nz, indexing='ij')
        at.append((np.array(o)+i.reshape(-1, 1)*np.array(u)+j.reshape(-1, 1)*np.array(z)).astype('f'))
        up.append(np.broadcast_to(np.array(n, 'f'), at[-1].shape))
        faces.append((o, u, n, z, x0, y0, w, h, nu, nz, float(sum(paint))))
    at, up = np.concatenate(at), np.concatenate(up)
    rays = Rays(points, tris, True)
    d, face = rays.cast(at+up*60, -up, 64, True)
    rays.close()
    free = (abs(d-60) < 1.8) & (face < -.99)
    if lit.any():
        rays = Rays(points, tris[lit], True)
        free &= abs(rays.cast(at+up*60, -up, 64)-60) > 3
        rays.close()
    seat = 0
    for o, u, n, z, x0, y0, w, h, nu, nz, shade in faces:
        open_ = free[seat:seat+nu*nz].reshape(nu, nz).copy()
        seat += nu*nz
        tone = 0 if shade < .25 else 1 if shade < .4 else 2 if shade < .95 else 3 if shade < 1.3 else 4
        r = random.Random('%s/skin/%.0f/%.0f/%.0f' % (hull.name, *o))
        for turn in range(14):
            if not open_.any(): break
            size, i0, i1, j0, j1 = largest(open_, w/nu, h/nz)
            open_[i0:i1, j0:j1] = False
            a0, a1, b0, b1 = x0+w*i0/nu, x0+w*i1/nu, y0+h*j0/nz, y0+h*j1/nz
            if size < 58000: break
            if min(a1-a0, b1-b0) < 105: continue
            e, f = u, z
            if a1-a0 < b1-b0: a0, a1, b0, b1, e, f = b0, b1, -a1, -a0, z, -u
            across, down = max(1, round((a1-a0)/r.uniform(760, 1300))), max(1, round((b1-b0)/r.uniform(330, 600)))
            # Quiet armour throughout, and trenches of plant along the plate.
            busy = r.random() < .45
            for j in range(down):
                busy = not busy and r.random() < .62
                for i in range(across):
                    k = tone*(QUIET+BUSY)+(QUIET+r.randrange(BUSY) if busy else r.randrange(QUIET))
                    s = r.choice((-1, 1))
                    c = o+e*(a0+(a1-a0)*(i+.5)/across)+f*(b0+(b1-b0)*(j+.5)/down)
                    mounts.append([districts.SKIN+k, rotor, *(e*(s*(a1-a0)/across/1006)), *(n*r.uniform(.75, 1.15)), *(f*(s*(b1-b0)/down/504)), *c])
    print(hull.name, len(mounts)-start, 'skins', flush=True)


def raise_bays(mounts, first):
    """Bays that share a plate with the skin stand on top of it."""
    if first in (0, len(mounts)): return
    skin = np.array(mounts[first:], 'f')
    near = KDTree(len(skin))
    for i, c in enumerate(skin[:, 11:]): near.insert(c, i)
    near.balance()
    for m in mounts[:first]:
        p, n = Vector(m[11:14]), Vector(m[5:8]).normalized()
        for c, i, d in near.find_range(p, 760):
            x, y, z = (Vector(skin[i, k:k+3]) for k in (2, 5, 8))
            if abs((p-c).dot(n)) > 3 or y.normalized().dot(n) < .98: continue
            if abs((p-c).dot(x))/x.length_squared < 505 and abs((p-c).dot(z))/z.length_squared < 255:
                m[11:14] = p+n*5
                break


def boxes(mounts):
    """A plain block over every bay, to keep the small works off it."""
    size = []
    for k in range(districts.BAYS):
        f = []
        for level in 'BM':
            yard = Yard('District%d%s' % (k, level), False)
            districts.bay(yard, k, level)
            f += [p for c, row in yard.faces for p in row]
        f = np.array(f)
        size.append((f.min(0), np.minimum(f.max(0), (1e9, 130, 1e9))))
    m = np.array(mounts, 'f')
    lo, hi = (np.array([s[i] for s in size], 'f')[m[:, 0].astype(int)] for i in (0, 1))
    lo[:, 1] = -2
    points = np.stack([sum(m[:, 2+3*j:5+3*j]*(hi if c >> j & 1 else lo)[:, j:j+1] for j in range(3))+m[:, 11:14] for c in range(8)], axis=1)
    quads = np.array([(2, 6, 7), (2, 7, 3), (0, 2, 3), (0, 3, 1), (4, 5, 7), (4, 7, 6), (0, 4, 6), (0, 6, 2), (1, 3, 7), (1, 7, 5)])
    return points.reshape(-1, 3), (np.arange(len(m))[:, None, None]*8+quads).reshape(-1, 3)


class Dock(Shop):
    """Takes a part wherever plain hull lies under all of it."""
    def __init__(self, seed, palette, tree, taken):
        super().__init__(seed, palette)
        self.tree, self.taken = tree, taken

    def place(self, name, f, x, y, z=0., turn=0., gain=1.):
        L, W = SIZE[name]
        h = TALL.get(name, 30 if PARTS[INDEX[name]][5] == 'w' else 14)+9
        for a, b in ((0, 0), (-.47, -.44), (.47, .44), (.47, -.44), (-.47, .44), (0, .44), (0, -.44), (.24, 0), (-.24, 0)):
            hit, _, face, d = self.tree.ray_cast(f.at(x+a*L, y+b*W, z)+f.n*h, -f.n, h+3)
            if hit is None or d < h-2.4 or self.taken[face]: return False
        # A surface seen from behind means this face is inside something.
        hit, n, _, _ = self.tree.ray_cast(f.at(x, y, z+h), f.n, 2600)
        if hit is not None and n.dot(f.n) > 0: return False
        return super().place(name, f, x, y, z, turn, gain)


def clothe(shop, hull):
    """Small works in strakes over every broad face. Ships pass within a few
    hundred metres of the terminals. The rest of the port is met from farther
    off and carries larger pieces."""
    style = dict(works=1.1, size=120)
    berths = hull.name in BERTHS
    runs, quiet = ((42, 56, 72, 96, 150, 196, 240), .2) if berths else ((72, 110, 150, 196, 196, 196, 240), .34)
    for ring, n, size, paint in hull.broad(5200 if berths else 24000):
        o = sum(ring, Vector())/len(ring)
        if max(abs((v-o).dot(n)) for v in ring) > 1.4: continue
        if hull.name == 'Equator' and o.y < -900 and math.hypot(o.x, o.z) > 37600: continue
        r = random.Random('%s/%.0f/%.0f/%.0f' % (hull.name, *o))
        wall = abs(n.y) < .5
        along = None if wall else max((v-ring[i-1] for i, v in enumerate(ring)), key=lambda v: v.length_squared)
        f = Sheet(n, o, along)
        poly = [(*f.local(v), 5.) for v in ring]
        if area(poly) < 0: poly = poly[::-1]
        if any(p[0]*(q[1]-t[1])+q[0]*(t[1]-p[1])+t[0]*(p[1]-q[1]) < -1e-3 for p, q, t in zip(poly, poly[1:]+poly[:1], poly[2:]+poly[:2])): continue
        poly = [(x, y, -1) for x, y, g in shrink(poly)]
        if len(poly) < 3: continue
        x0, x1, y0, y1 = bounds(poly)
        if y1-y0 < 16 or x1-x0 < 60: continue
        base, used = bright(tuple(paint)), []
        y = y0
        while y < y1-15:
            pitch = min(r.choice(runs), y1-y)
            if y1-y-pitch < 26: pitch = y1-y
            row = clip(clip(poly, 0, -1, -y, 0), 0, 1, y+pitch, 0)
            y += pitch+r.choice((0, 0, 6, 20))
            if len(row) < 3: continue
            if r.random() < (quiet if berths or pitch > 90 else .7): continue
            # Machinery is seldom painted like the plate it stands on.
            tone = base*r.choice((1, 1, .8, .55, .4, .4, .3)) if base > 1.2 else base*r.choice((1, 1, 1.35, 1.8, .7))
            used += dress(shop, f, row, 0, tone, style, '%s/%.0f/%.0f/%.0f' % (hull.name, *f.at(*row[0][:2])))
        yield f, poly, used, base, r


def sheathe(shop, fields, rays, glazing, cell=8.):
    """Fitted plates over all that is still bare, in the paint of the hull.
    One grid of rays finds the open ground on every face at once."""
    grids, at, up = [], [], []
    for f, poly, used, tone, r in fields:
        x0, x1, y0, y1 = bounds(poly)
        nx, ny = int((x1-x0)/cell), int((y1-y0)/cell)
        x, y = (g.ravel() for g in np.meshgrid(x0+(np.arange(nx)+.5)*cell, y0+(np.arange(ny)+.5)*cell, indexing='ij'))
        at.append((np.array(f.at(0, 0, 0))+x[:, None]*np.array(f.x)+y[:, None]*np.array(f.y)).astype('f'))
        up.append(np.broadcast_to(np.array(f.n, 'f'), at[-1].shape))
        grids.append((x0, y0, nx, ny))
    at, up = np.concatenate(at), np.concatenate(up)
    d, face = rays.cast(at+up*40, -up, 42, True)
    free = (abs(d-40) < 1.3) & (face < -.99)
    if glazing: free &= abs(glazing.cast(at+up*40, -up, 42)-40) > 3
    # Under the block of a bay, or deep inside another hull.
    k = np.nonzero(free)[0]
    d, face = rays.cast(at[k]+up[k], up[k], 134, True)
    free[k[(d < 133) & (face > 0)]] = False
    k = np.nonzero(free)[0]
    side = np.cross(up[k], np.where(abs(up[k][:, 1:2]) < .9, np.array([[0, 1, 0]], 'f'), np.array([[1, 0, 0]], 'f')))
    buried = np.ones(len(k), bool)
    for lean in (0, .9, -.9):
        way = up[k]+side*lean
        way /= np.linalg.norm(way, axis=1, keepdims=True)
        d, face = rays.cast(at[k]+up[k], way.astype('f'), 9000, True)
        buried &= (d < 8999) & (face > 0)
    free[k[buried]] = False
    seat = count = 0
    for (f, poly, used, tone, r), (x0, y0, nx, ny) in zip(fields, grids):
        open_ = free[seat:seat+nx*ny].reshape(nx, ny).copy()
        seat += nx*ny
        def patch(x, y, l, w): return slice(max(0, int((x-l/2-x0)/cell+.4)), max(0, int((x+l/2-x0)/cell+.6))), slice(max(0, int((y-w/2-y0)/cell+.4)), max(0, int((y+w/2-y0)/cell+.6)))
        for u, v, l, w in used: open_[patch(u, v, l, w)] = False
        # Whole sheets first, then short ones in between, moved over by halves.
        for names, across, over in ((CLAD, 0, 0), (PATCH, 0, 0), (PATCH, .5, 0), (PATCH, 0, .5), (PATCH, .5, .5)):
            L, W = SIZE[names[0]]
            n = int((ny*cell-4)/W-over)
            for j in range(n):
                y = y0+ny*cell/2+(j-(n-1)/2)*W
                a, b = reach(poly, y-W/2, y+W/2)
                m = int((b-a-4)/L-across)
                for i in range(m):
                    x = (a+b)/2+(i-(m-1)/2)*L
                    ground = open_[patch(x, y, L, W)]
                    if ground.size and ground.all() and r.random() < .9:
                        ground[:] = False
                        count += Shop.place(shop, r.choice(names), f, x, y, 0, r.choice((0, math.pi)), tone*r.uniform(.86, 1.1))
    print(count, 'plates', flush=True)


def scene(out, rotor):
    """Everything that turns together: outline, triangles, glazing."""
    names = ('Residence',) if rotor else tuple(k for k in FRAMES if k != 'Residence')+('A01', 'B01')
    return tree_of([Hull(out, name) for name in names])


def seats(out, name):
    """Bays on one assembly, kept until all are known."""
    hull, mounts = Hull(out, name), []
    foundations(hull, mounts)
    first = len(mounts)
    skins(hull, mounts)
    raise_bays(mounts, first)
    np.save(out/(name+'.seats.npy'), np.array(mounts, 'f').reshape(-1, 14))


def bays(out):
    """Write the catalogue of repeated bays."""
    mounts = []
    arteries(mounts)
    loop(mounts)
    mounts = np.concatenate([np.array(mounts+rings(), 'f')]+[np.load(out/(name+'.seats.npy')) for name in FRAMES])
    m = mounts
    seen = np.zeros(len(m), bool)
    for rotor in (0, 1):
        # Bays whose sky is the inside of another hull are never seen.
        points, tris, _ = scene(out, rotor)
        ids = np.nonzero(m[:, 1] == rotor)[0]
        n = m[ids, 5:8]/np.linalg.norm(m[ids, 5:8], axis=1, keepdims=True)
        at = np.concatenate([m[ids, 11:14]+m[ids, 2:5]*(1000*s)+n*6 for s in (-.38, 0, .38)])
        rays = Rays(points, tris, True)
        d, face = rays.cast(at, np.concatenate((n, n, n)), 9000, True)
        rays.close()
        seen[ids] = ((d > 1e8) | (face < 0)).reshape(3, -1).any(0)
    m = m[seen]
    print(len(seen), 'bays,', len(m), 'in sight', flush=True)
    m.astype('<f4').tofile('assets/station/districts.bin')


def small(out, palette, name):
    """Small works for one assembly, and the rays that shade them."""
    rotor = int(name == 'Residence')
    m = np.fromfile('assets/station/districts.bin', '<f4').reshape(-1, 14)
    points, tris, lit = scene(out, rotor)
    extra, quads = boxes(m[m[:, 1] == rotor])
    points, tris, taken = np.concatenate((points, extra)), np.concatenate((tris, quads+len(points))), np.concatenate((lit, np.ones(len(quads), bool)))
    hull = Hull(out, name)
    # Only what lies near this assembly can stand in the way.
    lo, hi = hull.xyz.min(0)-300, hull.xyz.max(0)+300
    corner = points[tris]
    near = ((corner.min(1) < hi) & (corner.max(1) > lo)).all(1)
    shop = Dock('dock/'+name, palette, grow(points, tris[near]), taken[near])
    fields = list(clothe(shop, hull))
    glazing = Rays(points, tris[taken], True) if taken.any() else None
    rays = Rays(points, tris, True)
    if name in BERTHS: sheathe(shop, fields, rays, glazing)
    return shop, rays
