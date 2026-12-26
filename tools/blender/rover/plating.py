"""Fitted plating over a folded form.

A form is drawn once as flat facets, starboard half only (x >= 0). Facets that
carry the same `sheet` are one pressed plate, folded where they meet; between
different sheets, and along every cut, there is a joint. `finish` then makes
each plate a separate solid-edged piece: a real gap, a rolled lip, a return
into the joint, a pressed radius on the folds, and a dark bed underneath.
"""
from math import cos, hypot, pi, sin

import bmesh
import bpy
from mathutils import Vector as V

AXES = {'x': V((1, 0, 0)), 'y': V((0, 1, 0)), 'z': V((0, 0, 1))}


def tone(key):
    n = sin(key*78.233+12.9898)*43758.5453
    return n-(int(n) if n > 0 else int(n)-1)


class Pocket:
    """A formed recess: its frame lets the fittings inside be placed."""

    def __init__(self, rim, normal, depth, up):
        self.rim, self.n, self.depth = rim, normal, depth
        self.c = sum(rim, V((0, 0, 0)))/len(rim)
        self.v = (up-normal*up.dot(normal)).normalized()
        self.u = self.v.cross(normal).normalized()

    def at(self, u, v, d=0.0):
        """u to the right seen from outside, v up, d out of the floor."""
        return self.c+self.u*u+self.v*v-self.n*(self.depth-d)


class Plating:
    def __init__(self, name, inside, mesh, gap=.0055, lip=.0032, depth=.024, fold=.016, bed='seal', both=True):
        self.name, self.inside, self.mesh = name, V(inside), mesh
        self.gap, self.lip, self.depth, self.fold, self.bed = gap, lip, depth, fold, bed
        self.both = both                       # the port half is a mirror image
        self.bm = bmesh.new()
        self.key = self.bm.faces.layers.int.new('key')
        self.sheet = self.bm.faces.layers.int.new('sheet')
        self.seam = self.bm.edges.layers.int.new('seam')
        self.spots, self.keys, self.sheets, self.plane = {}, [], [], {}
        self.finish_of, self.no_screws = {}, set()

    # ---- drawing -----------------------------------------------------------
    def _vert(self, p):
        k = tuple(round(c, 4) for c in p)
        if k not in self.spots or not self.spots[k].is_valid:
            self.spots[k] = self.bm.verts.new(k)
        return self.spots[k]

    def facet(self, key, points, m, sheet=None, out=None, screws=True):
        """out: a point the facet faces away from, if not the form's own."""
        pts = [V(p) for p in points]
        n = V((0, 0, 0))
        for a, b in zip(pts, pts[1:]+pts[:1]):
            n += V(((a.y-b.y)*(a.z+b.z), (a.z-b.z)*(a.x+b.x), (a.x-b.x)*(a.y+b.y)))
        n.normalize()
        c = sum(pts, V((0, 0, 0)))/len(pts)
        if n.dot(c-(V(out) if out else self.inside)) < 0:
            pts.reverse()
            n = -n
        sheet = sheet or key
        if key not in self.keys:
            self.keys.append(key)
        if sheet not in self.sheets:
            self.sheets.append(sheet)
        f = self.bm.faces.new([self._vert(p) for p in pts])
        f[self.key], f[self.sheet] = self.keys.index(key), self.sheets.index(sheet)
        self.plane[key] = (c, n)
        self.finish_of[key] = m
        if not screws:
            self.no_screws.add(key)
        return self

    def pressed(self, key, points, m, sheet=None, margin=.05, depth=.014, slope=.022, screws=True, out=None):
        """A plate with its middle pressed in: border, walls and field in one sheet."""
        pts = [V(p) for p in points]
        n = V((0, 0, 0))
        for a, b in zip(pts, pts[1:]+pts[:1]):
            n += (a-pts[0]).cross(b-pts[0])
        n.normalize()
        c = sum(pts, V((0, 0, 0)))/len(pts)
        if n.dot(c-(V(out) if out else self.inside)) < 0:
            pts.reverse()
            n = -n
        def drawn(d):
            res = []
            for a, b, e in zip(pts[-1:]+pts[:-1], pts, pts[1:]+pts[:1]):
                k1, k2 = n.cross((b-a).normalized()), n.cross((e-b).normalized())
                k = (k1+k2).normalized()
                res.append(b+k*(d/max(.3, k.dot(k1))))
            return res
        i, f = drawn(margin), [q-n*depth for q in drawn(margin+slope)]
        sheet, k = sheet or key, len(pts)
        for j in range(k):
            t = (j+1) % k
            self.facet(key, [pts[j], pts[t], i[t], i[j]], m, sheet, out, screws)
        for j in range(k):
            t = (j+1) % k
            self.facet(key+' wall', [i[j], i[t], f[t], f[j]], m, sheet, c-n*9, False)
        self.facet(key+' field', f, m, sheet, out, False)
        self.plane[key] = (c, n)
        return self

    def _of(self, keys, where=None):
        keys = [keys] if isinstance(keys, str) else keys
        ids = None if keys is None else {self.keys.index(k) for k in keys}
        return [f for f in self.bm.faces if (ids is None or f[self.key] in ids)
                and (where is None or where(f.calc_center_median()))]

    def _slice(self, faces, co, no):
        geom = list({e for f in faces for e in f.verts[:]+f.edges[:]})+faces
        before = set(self.bm.faces)
        cut = bmesh.ops.bisect_plane(self.bm, geom=geom, dist=1e-5, plane_co=co, plane_no=no)
        edges = [g for g in cut['geom_cut'] if isinstance(g, bmesh.types.BMEdge)]
        fresh = [f for f in self.bm.faces if f not in before]
        return edges, [f for f in faces if f.is_valid]+fresh

    def cut(self, keys, co, no, where=None):
        """A joint where a plane crosses the facets."""
        edges, _ = self._slice(self._of(keys, where), V(co), V(no))
        for e in edges:
            e[self.seam] = 1
        return self

    def cut_line(self, keys, axis, a, b, where=None):
        """A joint along a line, seen along `axis`; it runs right across the facets."""
        a, b = self._lift(axis, a), self._lift(axis, b)
        return self.cut(keys, a, (b-a).cross(AXES[axis]).normalized(), where)

    @staticmethod
    def _lift(axis, p):
        return V({'x': (0, *p), 'y': (p[0], 0, p[1]), 'z': (*p, 0)}[axis])

    def _region(self, keys, axis, poly):
        """Faces of the facets that lie inside a convex outline."""
        pts = [self._lift(axis, p) for p in poly]
        c = sum(pts, V((0, 0, 0)))/len(pts)
        faces = self._of(keys)
        for a, b in zip(pts, pts[1:]+pts[:1]):
            no = (b-a).cross(AXES[axis]).normalized()
            if no.dot(c-a) < 0:
                no = -no
            _, faces = self._slice(faces, a, no)
            faces = [f for f in faces if no.dot(f.calc_center_median()-a) > 1e-6]
        return faces

    def hole(self, keys, axis, poly):
        faces = self._region(keys, axis, poly)
        if not faces:
            print('  %s: no hole at %s' % (self.name, poly[0]))
        bmesh.ops.delete(self.bm, geom=faces, context='FACES')
        return self

    def hatch(self, keys, axis, poly, m=None, sheet=None):
        """An outline cut free: the plate inside it is a cover of its own."""
        faces = set(self._region(keys, axis, poly))
        name = sheet or 'hatch %d' % len(self.sheets)
        self.sheets.append(name)
        if m:
            self.keys.append(name)
            self.finish_of[name] = m
        for f in faces:
            f[self.sheet] = self.sheets.index(name)
            if m:
                f[self.key] = self.keys.index(name)
        for f in faces:
            for e in f.edges:
                if any(g not in faces for g in e.link_faces):
                    e[self.seam] = 1
        return self

    def on(self, key, axis, p):
        """The point of a facet's plane that is seen at p along an axis."""
        c, n = self.plane[key]
        q = self._lift(axis, p)
        d = AXES[axis]
        return q+d*((c-q).dot(n)/d.dot(n))

    def pocket(self, key, axis, poly, depth, m='graphite', floor=None, up=(0, 0, 1), flange=.006):
        """A hole with a formed liner in it."""
        self.hole(key, axis, poly)
        rim = [self.on(key, axis, p) for p in poly]
        n = self.plane[key][1]
        turn = sum(((b-a).cross(c-b) for a, b, c in zip(rim, rim[1:]+rim[:1], rim[2:]+rim[:2])), V((0, 0, 0)))
        if turn.dot(n) < 0:
            rim.reverse()
        c = sum(rim, V((0, 0, 0)))/len(rim)
        k = len(rim)
        grow = lambda d, s: [p+(p-c).normalized()*s-n*d for p in rim]
        rings = [grow(.004, flange), grow(.004, -.001), grow(.009, -.006), grow(depth, -.012)]
        vs = [p for r in rings for p in r]
        fs = [(j*k+i, j*k+(i+1) % k, (j+1)*k+(i+1) % k, (j+1)*k+i) for j in range(3) for i in range(k)]
        for way in (1, -1) if c.x > .02 and self.both else (1,):
            flip = lambda q: V((way*q.x, q.y, q.z))
            self.mesh(self.name+' | pocket', [flip(q) for q in vs], [f[::way] for f in fs], m, fix=False)
            self.mesh(self.name+' | pocket floor', [flip(q) for q in rings[-1]], [tuple(range(k))[::way]], floor or m, fix=False)
        return Pocket(rim, n, depth, V(up))

    # ---- making the plates -------------------------------------------------
    def finish(self, pitch=.52, inset=.022, screw=.0052):
        bm = self.bm
        if self.both:
            for v in bm.verts:
                if abs(v.co.x) < 1e-4:
                    v.co.x = 0
            dup = bmesh.ops.duplicate(bm, geom=bm.verts[:]+bm.edges[:]+bm.faces[:])['geom']
            for v in dup:
                if isinstance(v, bmesh.types.BMVert):
                    v.co.x = -v.co.x
            bmesh.ops.reverse_faces(bm, faces=[f for f in dup if isinstance(f, bmesh.types.BMFace)])
            bmesh.ops.remove_doubles(bm, verts=[v for v in bm.verts if v.co.x == 0], dist=1e-4)
        bm.normal_update()
        self._bed(bm)
        left, count, heads = set(bm.faces), 0, []
        while left:
            seed = left.pop()
            part, queue = [seed], [seed]
            while queue:
                f = queue.pop()
                for e in f.edges:
                    if e[self.seam] or len(e.link_faces) != 2:
                        continue
                    for g in e.link_faces:
                        if g in left and g[self.sheet] == f[self.sheet]:
                            left.discard(g)
                            part.append(g)
                            queue.append(g)
            count += 1
            key = self.keys[seed[self.key]]
            self._plate(part, self.finish_of[key], count, heads if key not in self.no_screws else None,
                        pitch, inset)
        self._screws(heads, screw)
        print('  %-18s %3d plates %4d screws' % (self.name, count, len(heads)))
        bm.free()

    def _bed(self, bm):
        vs = [v.co-v.normal*min(3, v.calc_shell_factor())*(self.depth-.003) for v in bm.verts]
        index = {v: i for i, v in enumerate(bm.verts)}
        fs = [tuple(index[v] for v in f.verts) for f in bm.faces]
        self.mesh(self.name+' | bed', vs, fs, self.bed, fix=False)

    def _plate(self, part, m, count, heads, pitch, inset):
        index, vs, fs = {}, [], []
        for f in part:
            row = []
            for v in f.verts:
                if v not in index:
                    index[v] = len(vs)
                    vs.append(v.co.copy())
                row.append(index[v])
            fs.append(row)
        bm = bmesh.new()
        pts = [bm.verts.new(p) for p in vs]
        for row in fs:
            bm.faces.new([pts[i] for i in row])
        bm.normal_update()
        bmesh.ops.dissolve_limit(bm, angle_limit=.002, verts=[], edges=[e for e in bm.edges if e.is_manifold
                                 and e.calc_face_angle(0) < .002 and self._single(e)])
        ring = bmesh.ops.inset_region(bm, faces=bm.faces[:], use_boundary=True, use_even_offset=True,
                                      thickness=self.gap/2)['faces']
        bmesh.ops.delete(bm, geom=ring, context='FACES')
        bm.normal_update()
        if heads is not None:
            self._pitch_out(bm, heads, pitch, inset)
        folds = [e for e in bm.edges if e.is_manifold and e.calc_face_angle(0) > .06]
        if folds:
            bmesh.ops.bevel(bm, geom=folds, affect='EDGES', offset=self.fold, segments=3, profile=.5,
                            clamp_overlap=True)
            bm.normal_update()
        rim = [e for e in bm.edges if e.is_boundary]
        normal = {v: v.normal.copy() for e in rim for v in e.verts}
        out = bmesh.ops.extrude_edge_only(bm, edges=rim)['geom']
        low = [g for g in out if isinstance(g, bmesh.types.BMVert)]
        near = {tuple(round(c, 6) for c in v.co): n for v, n in normal.items()}
        for v in low:
            v.co -= near.get(tuple(round(c, 6) for c in v.co), V((0, 0, 1)))*self.depth
        bm.normal_update()
        bmesh.ops.bevel(bm, geom=[e for e in rim if e.is_valid], affect='EDGES', offset=self.lip, segments=2,
                        profile=.5, clamp_overlap=True)
        ob = self.mesh(self.name+' | plate', *_take(bm), m, fix=False)
        shade(ob)
        attr = ob.data.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        attr.data.foreach_set('color', [tone(count), 0, 0, 0]*len(ob.data.loops))
        bm.free()

    @staticmethod
    def _single(e):
        """Two coplanar faces may become one only if they share a single edge."""
        a, b = e.link_faces
        return sum(1 for k in a.edges if b in k.link_faces) == 1

    def _pitch_out(self, bm, heads, pitch, inset):
        for f in bm.faces:
            sides = [(l.vert.co, l.link_loop_next.vert.co, l.edge.is_boundary) for l in f.loops]
            runs = []
            for a, b, free in sides:
                if not free:
                    runs.append(None)
                elif runs and runs[-1] and (runs[-1][1]-runs[-1][0]).normalized().dot((b-a).normalized()) > .9995:
                    runs[-1] = (runs[-1][0], b)
                else:
                    runs.append((a, b))
            for run in runs:
                if not run:
                    continue
                a, b = run
                d, length = (b-a).normalized(), (b-a).length
                into = f.normal.cross(d)
                n = max(1, round((length-.09)/pitch))
                if length < .16:
                    continue
                for i in range(n+1):
                    p = a+d*(.045+(length-.09)*i/n)+into*inset
                    if self._within(f, p, inset*.6) and all((p-q).length > .05 for q, _ in heads[-60:]):
                        heads.append((p, f.normal.copy()))

    @staticmethod
    def _within(f, p, margin):
        n = f.normal
        u = (f.verts[1].co-f.verts[0].co).normalized()
        v = n.cross(u)
        flat = [((q.co-p).dot(u), (q.co-p).dot(v)) for q in f.verts]
        hit = False
        for (ax, ay), (bx, by) in zip(flat, flat[1:]+flat[:1]):
            if (ay > 0) != (by > 0) and 0 < (bx-ax)*(-ay)/(by-ay)+ax:
                hit = not hit
            dx, dy = bx-ax, by-ay
            t = max(0, min(1, -(ax*dx+ay*dy)/max(dx*dx+dy*dy, 1e-12)))
            if hypot(ax+t*dx, ay+t*dy) < margin:
                return False
        return hit

    def _screws(self, heads, r):
        """Countersunk, level with the plate: a dark seat, a head, a socket."""
        for label, m, r0, r1, z0, z1 in (('seat', 'seal', 1.32, .98, .0004, .0004),
                                         ('head', 'steel', 1.0, .46, .0006, .0012),
                                         ('socket', 'seal', .46, 0, .0009, .0009)):
            vs, fs = [], []
            for p, n in heads:
                u = n.orthogonal().normalized()
                w = n.cross(u)
                first, k = len(vs), 8 if r1 else 6
                for rr, z in ((r0, z0), (r1, z1)) if r1 else ((r0, z0),):
                    vs += [p+(u*cos(2*pi*i/k)+w*sin(2*pi*i/k))*(r*rr)+n*z for i in range(k)]
                if r1:
                    fs += [(first+i, first+(i+1) % k, first+(i+1) % k+k, first+i+k) for i in range(k)]
                else:
                    fs.append(tuple(first+i for i in range(k)))
            if vs:
                self.mesh(self.name+' | screw '+label, vs, fs, m, fix=False)


def _take(bm):
    bm.verts.index_update()
    return [v.co.copy() for v in bm.verts], [tuple(v.index for v in f.verts) for f in bm.faces]


def shade(ob, limit=.5):
    """Flat faces stay optically flat; the radii between them take the turn."""
    me = ob.data
    total = [V((0, 0, 0)) for _ in me.vertices]
    for p in me.polygons:
        p.use_smooth = True
        w = p.normal*p.area**.7
        for j in p.vertices:
            total[j] += w
    total = [t.normalized() if t.length > 1e-12 else V((0, 0, 1)) for t in total]
    me.normals_split_custom_set([total[j] if total[j].dot(p.normal) > limit else p.normal
                                 for p in me.polygons for j in p.vertices])
