"""Tools for sculpting bird volumes and growing feather tracts. Metres, x across, y up, z rostral."""
import gzip
from math import cos, sin, tau, sqrt
from random import Random
import struct
import numpy as np
import bpy
import bmesh
from mathutils import Vector as V

X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))
WHITE, INK = V((214, 215, 213)), V((40, 38, 39))


def union(a, b, k):
    return np.minimum(a, b) - .25 / k * np.square(np.maximum(k - np.abs(a - b), 0))


def ball(x, y, z, a, b, c):
    return (np.sqrt((x/a)**2 + (y/b)**2 + (z/c)**2) - 1) * min(a, b, c)


def sculpt(field, low, high, spacing):
    # Average the zero crossings of edges in each cell. Connect dual vertices
    # around each crossing. This permits concave orbital and mandibular forms.
    axes = [np.arange(a, b, spacing, dtype=np.float32) for a, b in zip(low, high)]
    d = field(*np.ix_(*axes))
    points = np.zeros((*d.shape, 4), dtype='f')
    quads = []
    strides = np.array(d.strides) // d.itemsize
    for axis in range(3):
        a = d.take(range(d.shape[axis]-1), axis)
        b = d.take(range(1, d.shape[axis]), axis)
        crossing = np.where((a > 0) != (b > 0))
        v = np.stack(crossing).astype('f')
        v[axis] += a[crossing] / (a[crossing] - b[crossing])
        base = np.dot(strides, np.stack(crossing))
        i, j = strides[(axis+1) % 3], strides[(axis+2) % 3]
        q = np.stack([base, base-i, base-i-j, base-j], axis=1)
        quads.append(q)
        hit = np.column_stack((v.T, np.ones(len(base))))
        for idx in q.T:
            points.reshape(-1, 4)[idx] += hit
    hit = points.reshape(-1, 4)
    mask = hit[:, 3] > 0
    idx = np.cumsum(mask) - 1
    verts = low + spacing * hit[mask, :3] / hit[mask, 3:4]
    mesh = bpy.data.meshes.new('Feather mantle')
    mesh.from_pydata(verts.tolist(), [], idx[np.concatenate(quads)].tolist())
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new('Muscle envelope', mesh)
    bpy.context.collection.objects.link(obj)
    return obj


class Skin:
    def __init__(self, lod):
        self.lod = lod
        self.vertices = []
        self.faces = []
        self.rng = Random(24771)
        self.folded = {}

    def save(self, path):
        # Structure of arrays, fixed quantisation. Keep the payload independent of
        # Blender version strings, build time, driver and glTF extension support.
        v = np.array(self.vertices)
        n = len(v)
        f = np.array(self.faces, dtype='<u2' if n < 65536 else '<u4')
        assert f.max() < n and abs(v[:, :3]).max() < 1.99
        payload = struct.pack('<4sII', b'AV02' if self.folded else b'AV01', n, f.size)
        payload += np.rint(v[:, :3]*16384).astype('<i2').tobytes()
        payload += np.rint(v[:, 3:6]*127).astype('i1').tobytes()
        payload += np.rint(v[:, 6:].clip(0, 255)).astype('u1').tobytes()
        payload += f.tobytes()
        if self.folded:
            # Matching topology in the wing's packed and spread positions.
            pose = np.zeros((n, 6))
            for i, vertex in self.folded.items():
                pose[i] = vertex[:6]
            assert np.isfinite(pose).all() and abs(pose[:, :3]).max() < 1.99
            payload += np.rint(pose[:, :3]*16384).astype('<i2').tobytes()
            payload += np.rint(pose[:, 3:6]*127).astype('i1').tobytes()
        path.write_bytes(gzip.compress(payload, compresslevel=7, mtime=0))
        print(path.name, n, len(f), path.stat().st_size, flush=True)

    def vertex(self, p, n, col, kind=0, u=0, v=0, seed=0):
        self.vertices.append((*p, *n, *col, 255*u, 255*v, kind, seed))

    def patch(self, across, along, sample):
        start = len(self.vertices)
        for j in range(along+1):
            for i in range(across+1):
                k = len(self.vertices)
                sample(i/across, j/along)
                if i and j:
                    self.faces.extend(((k-across-2, k-1, k), (k, k-across-1, k-across-2)))
        assert len(self.vertices) - start == (across+1)*(along+1)

    def sphere(self, p, radius, col, kind=1, slices=12, rings=7):
        a, b, c = radius

        def sample(u, v):
            t, h = tau*u, (v-.5)*tau*.5
            n = V((cos(t)*cos(h), sin(h), sin(t)*cos(h)))
            norm = V((n.x/a, n.y/b, n.z/c)).normalized()
            self.vertex(V(p)+V((a*n.x, b*n.y, c*n.z)), norm, col, kind, u, v)
        self.patch(slices, rings, sample)

    def tube(self, curve, radius, col, kind, segments, sides=6, guide=Y):
        def sample(u, v):
            d = (curve(v+.0001)-curve(v-.0001)).normalized()
            x = d.cross(guide).normalized()
            n = x*cos(tau*u) + x.cross(d)*sin(tau*u)
            self.vertex(curve(v)+radius(v)*n, n, col, kind, u, v)
        self.patch(sides, segments, sample)

    def mantle(self, field, lo, hi, step, faces, color, tract):
        obj = sculpt(field, lo, hi, step)
        dec = obj.modifiers.new('Preserve muscle breaks', 'DECIMATE')
        dec.ratio = min(1, faces[self.lod]/(2*len(obj.data.polygons)))
        dec.use_collapse_triangulate = True
        deps = bpy.context.evaluated_depsgraph_get()
        source = obj.evaluated_get(deps)
        mesh = source.to_mesh()
        mesh.calc_loop_triangles()
        base = len(self.vertices)
        for v in mesh.vertices:
            self.vertex(v.co, v.normal, color(v.co, v.normal))
        rng = self.rng
        for tri in mesh.loop_triangles:
            self.faces.append(tuple(base+i for i in tri.vertices))
            if self.lod != 2:
                continue
            a, b, c = [mesh.vertices[i] for i in tri.vertices]
            ab, ac = b.co-a.co, c.co-a.co
            # Area sampling avoids clustering at high curvature and pole vertices.
            for _ in range(int(.5*ab.cross(ac).length * 24000 + rng.random())):
                u, v = rng.random(), rng.random()
                if u+v > 1:
                    u, v = 1-u, 1-v
                p = a.co+ab*u+ac*v
                n = (a.normal*(1-u-v)+b.normal*u+c.normal*v).normalized()
                tract(self, p, n, color(p, n))
        source.to_mesh_clear()
        mesh = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)

    def contour(self, p, n, flow, length, width, lift, col, kind=3):
        # Partly embedded roots, curved tips following the muscle envelope.
        rng = self.rng
        side = n.cross(flow).normalized()
        d = side.cross(n).normalized()
        if d.length < .5:
            return
        grain = rng.randrange(255)
        length *= rng.uniform(.72, 1.15)
        d = (d + side*rng.uniform(-.24, .24)).normalized()
        tint = col * rng.uniform(.91, 1.04)
        base = len(self.vertices)
        for u, t in ((0, -.54), (-1, -.02), (1, -.02), (0, .28), (-.68, .38), (.62, .41), (.06, .53)):
            a = u*width*.5
            tip = lift*(.65+t-abs(u)*.86) - (t*length)**2*4.3
            normal = (n+side*(u*.14)+d*(t*.32)).normalized()
            self.vertex(p+side*a+d*(t*length)+n*tip, normal, tint*(.95+.13*t), kind, .5+.5*u, t+.5, grain)
        for f in ((0, 1, 3), (0, 3, 2), (1, 4, 3), (3, 5, 2), (3, 4, 6), (3, 6, 5)):
            self.faces.append(tuple(i+base for i in f))

    def vane(self, root, tip, bend, width, camber, col, kind, seed,
             normal=Y, tilt=0, asym=.38, taper=.18, split=0, cuts=None, base=.57):
        """Cambered vane with independent webs, a swept rachis and worn tips."""
        ray = tip-root
        side = ray.cross(normal).normalized()
        axis = side.cross(ray).normalized()
        across, along = cuts or [(2, 2), (2, 4), (6, 12)][self.lod]
        def sample(u, v):
            s = (u-asym)/max(.001, asym if u < asym else 1-asym)
            # Spend tessellation where the barbs roll around the rachis tip.
            v = 1-(1-v)**1.68 if along > 4 else v
            curve = 4*v*(1-v)
            tip_shape = sqrt(max(.011, 1-(.34 if kind==10 else .79)*max(0, (v-1+taper)/taper)**3)) if along > 4 else 1-.18*v**4
            w = width * (.64+.36*sin(v*2.35)) * tip_shape
            if (split and abs(s) > .95 and abs(v-split) < .024):
                w *= .54
            off = (u-asym)*w
            bow = camber*(.55+.45*curve)
            tangent = (ray+bend*(4-8*v)).normalized()
            across_axis = (side+axis*(tilt-3.3*s*bow/width)).normalized()
            n = across_axis.cross(tangent).normalized()
            rounding = width * (.068 if kind == 10 else .203) * s*s * v**5
            pos = root + v*ray + curve*bend + side*off + axis*(off*tilt-s*s*bow) - tangent*rounding
            self.vertex(pos, n, col*(base+(1-base)*v**.73), kind, .5+.5*s, v, seed)
        self.patch(across, along, sample)
        if kind in (10, 11) and self.lod==2:
            # Raised distal shaft. The pale core is visible in oblique light.
            def center(t):
                return root + t*ray + 4*t*(1-t)*bend + axis*.00058
            self.tube(center, lambda t: .00077*(1-.78*t), V((166, 157, 145)), 16, 11, 4)
