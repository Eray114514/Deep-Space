"""Cut one outer skin into fitted panels.

The layout is drawn flat: in plan, or on any chart of the surface. Seams part
the skin, creases only fold it and holes leave an opening. Every panel is a solid-edged piece of the same surface:
the joints are real gaps with a rolled lip and a bed underneath, so neighbours
sit flush and share their edges instead of being laid on top of each other.
"""
from collections import defaultdict
from math import ceil, cos, hypot, pi, sin

import bpy
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt


def resample(points, step=.38, closed=False):
    """Break long runs so that they follow the camber."""
    pts = [Vector(p[:2]) for p in points]
    out = []
    for a, b in zip(pts, pts[1:] + pts[:1] if closed else pts[1:]):
        n = max(1, ceil((b-a).length/step))
        out.extend(a.lerp(b, i/n) for i in range(n))
    return out if closed else out + [pts[-1]]


def inside(polygon, x, y):
    hit = False
    for a, b in zip(polygon, polygon[1:]+polygon[:1]):
        if (a[1] > y) != (b[1] > y) and x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:
            hit = not hit
    return hit


def _distance(points, segments, reach):
    """Distance from each point to the nearest segment, no more than `reach`."""
    out = np.full(len(points), reach)
    order = np.argsort(points[:, 1])
    low = np.minimum(segments[:, 1], segments[:, 3])-reach
    high = np.maximum(segments[:, 1], segments[:, 3])+reach
    for i in range(0, len(order), 64):
        row = order[i:i+64]
        p = points[row]
        s = segments[(low < p[-1, 1]) & (high > p[0, 1])]
        if len(s):
            a, d = s[:, :2], s[:, 2:]-s[:, :2]
            r = p[:, None]-a
            t = np.clip((r*d).sum(2)/np.maximum((d*d).sum(1), 1e-12), 0, 1)
            out[row] = np.minimum(reach, np.sqrt(((r-d*t[..., None])**2).sum(2).min(1)))
    return out


def _turn(a, b, c):
    """Twice the area of abc seen from above, positive when it runs left."""
    return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)


class Shelter:
    """How much of the view off each spot the hull itself takes up. Worked out
    from the mould line, so it is as smooth as the skin. `rows` holds heights
    from the centreline out, then aft; the port half mirrors starboard."""

    def __init__(self, rows, y0, step, reach=2.2, turns=24):
        z = np.array(rows)
        z = np.concatenate([z[:0:-1], z])
        pad = int(reach/step)+1
        big = np.pad(z, pad, constant_values=-6.0)
        total = np.zeros_like(z)
        for i in range(turns):
            dx, dy = cos(2*pi*i/turns), sin(2*pi*i/turns)
            rise, first = np.zeros_like(z), None
            for r in np.arange(step*1.5, reach, step):
                a, b = pad+int(round(dx*r/step)), pad+int(round(dy*r/step))
                slope = (big[a:a+z.shape[0], b:b+z.shape[1]]-z)/r
                if first is None:
                    first = np.clip(slope, -1, 1)            # its own tangent plane
                rel = np.clip(slope-first, 0, None)
                rise = np.maximum(rise, rel*rel/(1+rel*rel)*(1-(r/reach)**2))
            total += rise/turns
        for _ in range(2):
            p = np.pad(total, 1, mode='edge')
            total = (p[:-2,1:-1]+p[2:,1:-1]+p[1:-1,:-2]+p[1:-1,2:]+2*p[1:-1,1:-1])/6
        self.field, self.x0, self.y0, self.step = total, -(len(rows)-1)*step, y0, step

    def __call__(self, x, y):
        f = self.field
        u, v = (x-self.x0)/self.step, (y-self.y0)/self.step
        i, j = min(max(int(u),0),f.shape[0]-2), min(max(int(v),0),f.shape[1]-2)
        u, v = u-i, v-j
        return float((f[i,j]*(1-u)+f[i+1,j]*u)*(1-v)+(f[i,j+1]*(1-u)+f[i+1,j+1]*u)*v)*1.5


class Skin:
    """`surface(x, y)` is the height of the outer mould line, seen from below.
    With `chart` it returns the point itself, and the skin faces d/dx cross
    d/dy (`flip` turns it over).

    outline, holes: closed polygons.  seams, creases: polylines.
    finish(x, y, area) -> (material, tone, lift): one call per panel, with a
    point inside it.  lift is how far the panel stands off its neighbours.
    """

    def __init__(self, surface, outline, seams, creases, holes, finish,
                 gap=.009, lip=.012, depth=.052, well=.20, spacing=.42, bed=.075, shade=None,
                 chart=False, flip=False):
        self.surface = surface
        self.chart, self.facing = chart, -1 if flip else 1
        self.shade = shade or (lambda x, y: 0.0)
        self.gap, self.lip, self.depth, self.well, self.bed = gap, lip, depth, well, bed
        self.finish = finish
        self._triangulate(outline, seams, creases, holes, spacing)
        self._regions()

    def _triangulate(self, outline, seams, creases, holes, spacing):
        verts, edges, kinds, ends = [], [], [], []

        def add(points, kind, closed):
            pts = resample(points, spacing*.9, closed)
            first = len(verts)
            verts.extend(pts)
            for i in range(len(pts)-(not closed)):
                edges.append((first+i, first+(i+1) % len(pts)))
                kinds.append(kind)
            if kind == 'seam' and not closed:
                ends.extend(((first, first, len(verts)), (len(verts)-1, first, len(verts))))

        add(outline, 'rim', True)
        for hole in holes:
            add(hole, 'well', True)
        for path, closed in seams:
            add(path, 'seam', closed)
        for path in creases:
            add(path, 'crease', False)
        self._join(verts, edges, kinds, ends, [tuple(p[:2]) for p in outline])
        lines = np.array([(*verts[a], *verts[b]) for a, b in edges])
        xs, ys = [v.x for v in verts], [v.y for v in verts]
        grid = []
        row = 0
        y = min(ys)
        while y < max(ys):
            x = min(xs) + (spacing*.5 if row % 2 else 0)
            while x < max(xs):
                grid.append((x, y))
                x += spacing
            y += spacing*.87
            row += 1
        grid = np.array(grid)
        bent = self._bent(outline, spacing*.36)
        keep = _distance(grid, lines, spacing*.5) > spacing*.36
        if len(bent):
            bent = bent[_distance(bent, lines, spacing*.5) > spacing*.17]
            keep &= np.array([((bent-p)**2).sum(1).min() > (spacing*.3)**2 for p in grid])
            verts.extend(Vector(p) for p in bent)
        verts.extend(Vector(p) for p in grid[keep])
        co, ed, tris, _, origin, _ = delaunay_2d_cdt(verts, edges, [], 0, 1e-5, True)
        self.co = [Vector(c) for c in co]
        rank = {'crease': 0, 'seam': 1, 'well': 2, 'rim': 3}
        self.kind = {}
        for (a, b), source in zip(ed, origin):
            if source:
                self.kind[frozenset((a, b))] = max((kinds[i] for i in source), key=rank.get)
        self.tris = [tuple(t) if self._area(t) > 0 else tuple(reversed(t)) for t in tris]
        self.ring = [tuple(p) for p in outline]
        self.wells = [[tuple(p) for p in hole] for hole in holes]

    def _area(self, t):
        a, b, c = (self.co[i] for i in t)
        return (b-a).cross(c-a)*.5

    def _join(self, verts, edges, kinds, ends, ring, reach=.09):
        """A joint that stops a hair short of the one it runs into leaves the
        two panels hanging together: move its end onto that line. It may also
        run out over the rim."""
        cuts = [e for e, kind in zip(edges, kinds) if kind != 'crease']
        for v, first, last in ends:
            p, best, spot = verts[v], reach, None
            for i, j in cuts:
                if first <= i < last:
                    continue
                a, d = verts[i], verts[j]-verts[i]
                q = a+d*max(0, min(1, (p-a).dot(d)/max(d.dot(d), 1e-12)))
                if (q-p).length < best:
                    best, spot = (q-p).length, q
            if spot is None and not inside(ring, *p):
                continue
            if spot is None:
                print('  open joint end at %.2f %.2f' % (p.x, p.y))
            else:
                verts[v] = spot

    def _bent(self, outline, step):
        """Closer points where the surface rolls over: long triangles across a
        knuckle would smear its shading."""
        ring = [tuple(p[:2]) for p in outline]
        x0, y0 = min(p[0] for p in ring), min(p[1] for p in ring)
        nx = ceil((max(p[0] for p in ring)-x0)/step)
        ny = ceil((max(p[1] for p in ring)-y0)/step)
        z = np.full((nx+1, ny+1, 3 if self.chart else 1), np.nan)
        for i in range(nx+1):
            for j in range(ny+1):
                if inside(ring, x0+i*step, y0+j*step):
                    z[i, j] = self.surface(x0+i*step, y0+j*step)
        turn = np.zeros(z.shape[:2])
        bend = lambda a, b, c: np.linalg.norm(a+b-2*c, axis=-1)/step
        turn[1:-1] = bend(z[2:], z[:-2], z[1:-1])
        turn[:, 1:-1] = np.fmax(turn[:, 1:-1], bend(z[:, 2:], z[:, :-2], z[:, 1:-1]))
        i, j = np.nonzero(np.nan_to_num(turn) > .05)
        return np.stack([x0+i*step, y0+j*step], 1)

    def _regions(self):
        """Panels are the triangles joined across anything but a cut. Whole
        panels are kept or dropped, by a point well inside their largest
        triangle: slivers along a straight rim have no reliable side."""
        across = defaultdict(list)
        for i, t in enumerate(self.tris):
            for k in range(3):
                across[frozenset((t[k], t[(k+1) % 3]))].append((i, k))
        parent = list(range(len(self.tris)*4))

        def find(i):
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        n = len(self.tris)
        for edge, uses in across.items():
            if self.kind.get(edge) in ('seam', 'well', 'rim') or len(uses) != 2:
                continue
            (i, _), (j, _) = uses
            parent[find(i)] = find(j)
            for v in edge:            # corners of a vertex that stay welded
                parent[find(n+i*3+self.tris[i].index(v))] = find(n+j*3+self.tris[j].index(v))
        self.corner = [[find(n+i*3+k) for k in range(3)] for i in range(n)]
        owned = defaultdict(list)
        for i in range(n):
            owned[find(i)].append(i)
        self.faces = []
        for tris in owned.values():
            big = max(tris, key=lambda i: self._area(self.tris[i]))
            seed = sum((self.co[v] for v in self.tris[big]), Vector((0, 0)))/3
            area = sum(self._area(self.tris[i]) for i in tris)
            if area > 2e-3 and inside(self.ring, *seed) and not any(inside(w, *seed) for w in self.wells):
                self.faces.append((tris, seed, area))

    def _point(self, x, y):
        return self.surface(x, y) if self.chart else Vector((x, y, self.surface(x, y)))

    def _along(self, x, y, d):
        """The surface direction a step `d` in the layout moves in."""
        if not self.chart:
            return Vector((d.x, d.y, 0))
        e = .012
        return (self.surface(x+d.x*e, y+d.y*e)-self.surface(x-d.x*e, y-d.y*e)).normalized()

    def _normal(self, x, y):
        e = .012
        s = self.surface
        if self.chart:
            return (s(x+e, y)-s(x-e, y)).cross(s(x, y+e)-s(x, y-e)).normalized()*self.facing
        return Vector((s(x+e, y)-s(x-e, y), s(x, y+e)-s(x, y-e), -2*e)).normalized()

    def _offset(self, v, before, after, fold):
        """Inset direction at a cut corner, per unit of (gap, lip)."""
        def solve(o1, o2):
            n1 = Vector((-before[0].y, before[0].x))
            n2 = Vector((-after[0].y, after[0].x))
            if fold:                    # keep a folded edge on its fold line
                n = (n1+n2).normalized() if (n1+n2).length > .2 else n1
                return fold*(max(o1, o2)/max(.45, fold.dot(n)))
            det = n1.x*n2.y-n1.y*n2.x
            if abs(det) < .06:
                if n1.dot(n2) < 0:
                    return Vector((0, 0))      # the blind end of a slit
                return n1*max(o1, o2)
            p = Vector(((o1*n2.y-o2*n1.y)/det, (n1.x*o2-n2.x*o1)/det))
            limit = 2.6*max(o1, o2)
            return p*(limit/p.length) if p.length > limit else p
        g1, g2 = before[1], after[1]
        return solve(g1, g2), solve(g1+self.lip, g2+self.lip)

    def build(self, mesh, bed):
        """`mesh(name, verts, faces, material)` places the parts."""
        self.panels = []
        slack = {'seam': self.gap, 'well': .004, 'rim': 0.0}
        for owned, seed, area in self.faces:
            cuts, folds, spots = [], {}, {}
            arrive, leave = {}, {}
            for i in owned:
                t = self.tris[i]
                for k in range(3):
                    p, q = t[k], t[(k+1) % 3]
                    kind = self.kind.get(frozenset((p, q)))
                    cp, cq = self.corner[i][k], self.corner[i][(k+1) % 3]
                    spots[cp] = p
                    if kind is None:
                        continue
                    d = (self.co[q]-self.co[p]).normalized()
                    if kind == 'crease':
                        folds.setdefault(cp, d)
                        folds.setdefault(cq, -d)
                    else:
                        leave[cp] = arrive[cq] = (d, slack[kind])
                        cuts.append((cp, cq, kind))
            material, tone, lift = self.finish(seed.x, seed.y, area)
            verts, flat, normals, dark, index = [], [], [], [], {}

            def place(key, xy, sink, out=None, roll=0, closed=0):
                """Normals and occlusion follow from the shape: averaging them
                over the thin triangles in a corner would tip the panel edge."""
                if key not in index:
                    n = self._normal(xy.x, xy.y)
                    index[key] = len(verts)
                    verts.append(self._point(xy.x, xy.y) + n*(lift-sink))
                    flat.append(Vector((xy.x, xy.y, 0)) if self.chart else verts[-1])
                    if out:        # a joint on a fold: each panel keeps its own side's slope
                        n = self._normal(xy.x-out.x*.06, xy.y-out.y*.06)
                    normals.append((n*(1-roll)+self._along(xy.x, xy.y, out)*roll).normalized() if out else n)
                    dark.append(1-(1-closed)*(1-self.shade(xy.x, xy.y)))
                return index[key]

            rings = {}
            deep = {c for a, b, kind in cuts if kind == 'well' for c in (a, b)}
            edge = {c for a, b, kind in cuts if kind == 'rim' for c in (a, b)}
            for c, v in spots.items():
                at = self.co[v]
                if c not in leave or c not in arrive:
                    rings[c] = [place((c, 0), at, 0)]
                    continue
                cut, top = self._offset(at, arrive[c], leave[c], folds.get(c))
                before, after = arrive[c][0], leave[c][0]
                out = Vector((before.y+after.y, -before.x-after.x, 0))
                out = out.normalized() if out.length > .1 else Vector((-before.x, -before.y, 0))
                near = (.10, .66, .92) if c in edge else (.04, .22, .62)    # the rim tucks under the hull
                rings[c] = [place((c, 0), at+top, 0, out, .06, near[0]),
                            place((c, 1), at+cut.lerp(top, .29), self.lip*.29, out, .45, near[1]),
                            place((c, 2), at+cut, self.lip, out, .85, near[2]),
                            place((c, 3), at+cut, self.well if c in deep else self.depth, out, 1, .97)]
            # A point nearer to a corner than the corner is drawn in would fold
            # the wall back on itself: let it share the corner's section.
            for a, b, _ in cuts:
                p, q = self.co[spots[a]], self.co[spots[b]]
                d = Vector((q.x-p.x, q.y-p.y, 0)).normalized()
                if rings[a] is rings[b] or all((flat[j]-flat[i]).dot(d) > .001
                                               for i, j in zip(rings[a], rings[b])):
                    continue
                pull = [(flat[rings[c][2]].xy-self.co[spots[c]].xy).length for c in (a, b)]
                keep, drop = (rings[a], rings[b]) if pull[0] > pull[1] else (rings[b], rings[a])
                rings = {c: keep if r is drop else r for c, r in rings.items()}
            polys = []
            for i in owned:                                   # wound to face the ground
                tri = tuple(rings[c][0] for c in reversed(self.corner[i]))
                # The bevel is drawn in from the cut. Along a nearly straight
                # side that turns a sliver inside out: its neighbour covers it.
                if _turn(*(flat[v] for v in tri)) < -1e-6:
                    polys.append(tri)
            for a, b, _ in cuts:
                for k in range(3 if rings[a] is not rings[b] else 0):
                    polys.append((rings[a][k], rings[b][k], rings[b][k+1], rings[a][k+1]))
            if self.chart and self.facing > 0:
                polys = [p[::-1] for p in polys]
            ob = mesh('Fitted panel', verts, polys, material)
            self._paint(ob, tone, normals, dark)
            self.panels.append((seed, area, [(self.co[spots[a]], self.co[spots[b]], kind)
                                             for a, b, kind in cuts]))
        self._bed(mesh, bed)

    def fasteners(self, choose, inset=.05, pitch=.23):
        """Points along the inside of the joints of every panel that
        choose(x, y, area) picks, square to the cut and clear of corners."""
        out = []
        for seed, area, cuts in self.panels:
            if not choose(seed.x, seed.y, area):
                continue
            after = {tuple(a): (a, b, kind) for a, b, kind in cuts}
            todo = dict(after)
            while todo:
                _, (a, b, kind) = todo.popitem()
                run = [(a, b, kind)]                     # one straight side of the panel
                for grow in (True, False):
                    while True:
                        if grow:
                            nxt = after.get(tuple(run[-1][1]))
                        else:
                            nxt = next((c for c in todo.values() if (c[1]-run[0][0]).length < 1e-6), None)
                        if not nxt or tuple(nxt[0]) not in todo:
                            break
                        d, e = (run[0][1]-run[0][0]).normalized(), (nxt[1]-nxt[0]).normalized()
                        if d.dot(e) < .985 or nxt[2] != kind:
                            break
                        del todo[tuple(nxt[0])]
                        run = run+[nxt] if grow else [nxt]+run
                if kind == 'rim':
                    continue
                path = [run[0][0]]+[r[1] for r in run]
                spans = [(q-p).length for p, q in zip(path, path[1:])]
                length = sum(spans)
                n = int((length-.16)/pitch)
                if n < 1:
                    continue
                for i in range(n+1):
                    at = .08+(length-.16)*i/n
                    for p, q, l in zip(path, path[1:], spans):
                        if at <= l+1e-9:
                            d = (q-p).normalized()
                            out.append(p+d*at+Vector((-d.y, d.x))*inset)
                            break
                        at -= l
        return out

    def _paint(self, ob, tone, normals, dark):
        """`Shade` holds 1 + occlusion; bake_occlusion takes it as it is."""
        me = ob.data
        me.polygons.foreach_set('use_smooth', [True]*len(me.polygons))
        me.normals_split_custom_set_from_vertices(normals)
        corner = np.empty(len(me.loops), dtype=np.int64)
        me.loops.foreach_get('vertex_index', corner)
        attr = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        attr.data.foreach_set('color', np.tile(np.array([tone, 0, 0, 1], np.float32), len(corner)))
        attr = me.attributes.new('Shade', 'FLOAT', 'CORNER')
        attr.data.foreach_set('value', 1+np.array(dark, np.float32)[corner])

    def _bed(self, mesh, material):
        """Backing strips close the joints without a second full skin."""
        verts, faces = [], []
        half = self.bed
        def tuck(p, root):
            """The surface ends at the rim and at each opening: so do the strips."""
            def on(q):
                return inside(self.ring, *q) and not any(inside(o, *q) for o in self.wells)
            if on(p):
                return p
            lo, hi = 0.0, 1.0
            for _ in range(9):
                t = (lo+hi)/2
                if on(root.lerp(p, t)):
                    lo = t
                else:
                    hi = t
            return root.lerp(p, lo*.9)
        for edge, kind in self.kind.items():
            if kind != 'seam':
                continue
            a, b = (self.co[i] for i in edge)
            m = (a+b)/2
            if not inside(self.ring, *m) or any(inside(o, *m) for o in self.wells):
                continue                                  # the joint was drawn past the edge
            d = (b-a).normalized()
            side = Vector((-d.y, d.x))*half
            near, far = a+d*.01, b-d*.01
            a, b = a-d*.02, b+d*.02
            first = len(verts)
            spots = [tuck(a-side, near), tuck(a+side, near), tuck(b+side, far), tuck(b-side, far)]
            if max(_turn(spots[k-2], spots[k-1], spots[k]) for k in range(4)) < 0:
                faces.append((first, first+1, first+2, first+3))
            else:                                         # a tucked corner dents the strip
                spots.append((near+far)/2)
                faces += [(first+k, first+(k+1) % 4, first+4) for k in range(4)]
            for p in spots:
                n = self._normal(p.x, p.y)
                verts.append(self._point(p.x, p.y) - n*(self.depth-.006))
        if self.chart and self.facing > 0:
            faces = [f[::-1] for f in faces]
        if faces:
            mesh('Joint bed', verts, faces, material)
