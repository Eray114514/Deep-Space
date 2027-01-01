"""Bodies that grow out of one another: tubes told by a line and a section, melted
together where they meet, cut, and turned into a skin; and what is laid on that skin.

Places are told as the game has them (x to the right, y up, z back) and turned to
design axes (nose -Y, up Z) on the way in.
"""
import sys
from pathlib import Path
import form_lean
from form import *
import form
import numpy as np
import openvdb
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

lerp = lambda a, b, t: a+(b-a)*t
sat = lambda t: max(0., min(1., t))
def ease(a, b, x):
    t = sat((x-a)/(b-a))
    return t*t*(3-2*t)
def D(x, y, z):
    """A place or a way as the game has it, in design axes."""
    return V((-x, z, y))


def curve(pts, step=.012):
    """Even steps along a smooth line through rows of numbers; all of them go along."""
    p = np.array(pts, float)
    out = []
    for i in range(len(p)-1):
        a, b, c, d = p[max(0, i-1)], p[i], p[i+1], p[min(len(p)-1, i+2)]
        n = max(2, int(np.linalg.norm((c-b)[:3])/step))
        for k in range(n):
            t = k/n
            m0, m1 = (c-a)/2, (d-b)/2
            out.append((2*t**3-3*t*t+1)*b+(t**3-2*t*t+t)*m0+(-2*t**3+3*t*t)*c+(t**3-t*t)*m1)
    return np.array(out+[p[-1]])


class Body:
    """A field of distances over a box, one half of it when it is the same on both sides."""
    def __init__(s, lo, hi, h=.0018, mirror=True):
        a, b = D(*lo), D(*hi)
        lo, hi = np.minimum(a, b), np.maximum(a, b)
        if mirror: lo[0], hi[0] = -h*2, max(-lo[0], hi[0])
        s.lo, s.h, s.mirror = np.array(lo, float), h, mirror
        s.n = np.ceil((np.array(hi)-s.lo)/h).astype(int)+1
        s.d = np.full(s.n, .03, np.float32)

    def _box(s, lo, hi):
        i0 = np.clip(np.floor((lo-s.lo)/s.h).astype(int), 0, s.n)
        i1 = np.clip(np.ceil((hi-s.lo)/s.h).astype(int)+1, 0, s.n)
        if (i1 <= i0).any(): return None, None
        ax = [(s.lo[k]+s.h*np.arange(i0[k], i1[k])).astype(np.float32) for k in range(3)]
        return tuple(slice(a, b) for a, b in zip(i0, i1)), ax

    def _tube(s, pts, power, flat):
        """Distance to a tube: rows of (x, y, z, half width, half height), told in the game's axes."""
        rows = curve(pts)
        # (one half stands for both: it is kept on the side the field is on)
        c = np.stack([rows[:, 0] if s.mirror else -rows[:, 0], rows[:, 2], rows[:, 1]], 1)
        w = rows[:, 3:5]
        far = w.max()+.03
        cut, ax = s._box(c.min(0)-far, c.max(0)+far)
        if cut is None: return None, None
        gx, gy, gz = np.meshgrid(*ax, indexing='ij', sparse=True)
        out = np.full([len(a) for a in ax], .03, np.float32)
        for i in range(len(c)-1):
            a, b = c[i], c[i+1]
            L = float(np.linalg.norm(b-a))
            if L < 1e-7: continue
            t = (b-a)/L
            side = np.array(flat, float)-t*np.dot(flat, t)
            side /= np.linalg.norm(side)
            n = np.cross(t, side)
            m = far+.01
            # only the cells round this piece
            q0 = np.minimum(a, b)-m; q1 = np.maximum(a, b)+m
            idx = [slice(*np.searchsorted(ax[k], (q0[k], q1[k]))) for k in range(3)]
            if any(j.stop <= j.start for j in idx): continue
            x, y, z = gx[idx[0]]-np.float32(a[0]), gy[:, idx[1]]-np.float32(a[1]), gz[:, :, idx[2]]-np.float32(a[2])
            along = x*t[0]+y*t[1]+z*t[2]
            u = np.clip(along/L, 0, 1)
            over = np.abs(along-u*L)
            p, q = np.abs(x*side[0]+y*side[1]+z*side[2]), np.abs(x*n[0]+y*n[1]+z*n[2])
            wa, wb = w[i, 0]+(w[i+1, 0]-w[i, 0])*u, w[i, 1]+(w[i+1, 1]-w[i, 1])*u
            r = ((p/wa)**power+(q/wb)**power+1e-9)**(1/power)
            e = np.sqrt(p*p+q*q)*(1-1/r)
            e = np.where(r < .3, -np.minimum(wa, wb)*.8, e)
            # flat at either end of it, and round only where one length goes on into the next
            end = np.full_like(over, -.03)
            if i == 0: end = np.maximum(end, -along)
            if i == len(c)-2: end = np.maximum(end, along-L)
            e = np.sqrt(np.maximum(e, 0)**2+over**2)+np.minimum(np.maximum(e, end), 0)
            view = out[idx[0], idx[1], idx[2]]
            np.minimum(view, e, out=view)
        return cut, out

    def add(s, pts, power=2.6, melt=.018, flat=(1, 0, 0)):
        cut, e = s._tube(pts, power, flat)
        if cut is None: return s
        d = s.d[cut]
        if melt:
            k = np.clip(.5+.5*(d-e)/melt, 0, 1)
            s.d[cut] = d+(e-d)*k-melt*k*(1-k)
        else: s.d[cut] = np.minimum(d, e)
        return s

    def cut(s, pts, power=2.6, melt=.006, flat=(1, 0, 0)):
        cut, e = s._tube(pts, power, flat)
        if cut is None: return s
        d, e = s.d[cut], -e
        k = np.clip(.5-.5*(d-e)/melt, 0, 1)
        s.d[cut] = d+(e-d)*k+melt*k*(1-k)
        return s

    def groove(s, a, b, wide=.0022, deep=.0016):
        """A joint line right round the body, where the plane between two places cuts it."""
        a, b = np.array(D(*a)), np.array(D(*b))
        n = (b-a)/np.linalg.norm(b-a)
        ax = [(s.lo[k]+s.h*np.arange(s.n[k])).astype(np.float32) for k in range(3)]
        far = np.abs((ax[0][:, None, None]-a[0])*n[0]+(ax[1][None, :, None]-a[1])*n[1]+(ax[2][None, None, :]-a[2])*n[2])
        near = (ax[0][:, None, None]-a[0])**2+(ax[1][None, :, None]-a[1])**2+(ax[2][None, None, :]-a[2])**2 < .085**2
        dip = np.clip(1-far/wide, 0, 1)**2*deep*near
        s.d += dip.astype(np.float32)
        return s

    def skin(s, name, ma, faces=30000):
        d = s.d
        lo = s.lo.copy()
        if s.mirror:
            d = np.concatenate([d[:2:-1], d[2:]], 0)
            lo[0] = -(d.shape[0]//2)*s.h
        g = openvdb.FloatGrid(background=.03)
        g.copyFromArray(d, tolerance=0)
        ps, quads = g.convertToQuads(isovalue=0)
        ps = ps*s.h+lo
        me = bpy.data.meshes.new(name)
        me.from_pydata(ps.tolist(), [], quads[:, ::-1].tolist())
        me.update()
        ob = bpy.data.objects.new(name, me)
        SC.collection.objects.link(ob)
        m = ob.modifiers.new('fair', 'SMOOTH'); m.factor = .5; m.iterations = 3
        many = len(quads)*2
        if many > faces:
            m = ob.modifiers.new('thin', 'DECIMATE'); m.ratio = faces/many; m.use_symmetry = s.mirror; m.symmetry_axis = 'X'
        dg = bpy.context.evaluated_depsgraph_get()
        out = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
        # it leans as the field does, which is smoother than any mesh
        co = np.empty(len(out.vertices)*3, np.float32); out.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        q = (co-lo)/s.h
        grad = []
        for k in range(3):
            e = np.zeros(3); e[k] = 1.2
            grad.append(_at(d, q+e)-_at(d, q-e))
        nr = np.stack(grad, 1); nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-9)
        out.materials.clear(); out.materials.append(M[ma])
        fn = np.empty(len(out.polygons)*3, np.float32); out.polygons.foreach_get('normal', fn); fn = fn.reshape(-1, 3)
        va = np.empty(len(out.loops), np.int32); out.loops.foreach_get('vertex_index', va)
        many_ = np.empty(len(out.polygons), np.int32); out.polygons.foreach_get('loop_total', many_)
        if (np.repeat(fn, many_, 0)*nr[va]).sum() < 0: out.flip_normals()
        for p in out.polygons: p.use_smooth = True
        out.normals_split_custom_set_from_vertices(nr.tolist())
        print(name, 'faces', len(out.polygons), 'of', many, flush=True)
        return Skin(link_obj(name, out))


def _at(d, q):
    q = np.clip(q, 0, np.array(d.shape)-1.001)
    i = q.astype(int); f = q-i
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                out = out+d[i[:, 0]+a, i[:, 1]+b, i[:, 2]+c]*np.abs(1-a-f[:, 0])*np.abs(1-b-f[:, 1])*np.abs(1-c-f[:, 2])
    return out


class Skin:
    """What a body was turned into, to lay things on. Ways are the game's; `way` looks at the skin."""
    def __init__(s, ob):
        s.ob = ob
        # (told where it is on the machine, whatever group it is drawn in: bike.py sets that back)
        s.tree = BVHTree.FromPolygons([v.co.copy() for v in ob.data.vertices], [tuple(p.vertices) for p in ob.data.polygons])

    def hit(s, p, way):
        """Where a line from p along `way` meets it, and how it lies there."""
        w = D(*way).normalized()
        got = s.tree.ray_cast(D(*p), w, .4)
        if got[0] is None: got = s.tree.find_nearest(D(*p))
        q, n = got[0], got[1]
        # (a face is flat: what is laid over many of them wants the round of it)
        n = V(s._round(q, n))
        return q, n if n.dot(w) < 0 else -n

    def _round(s, q, n):
        out = V((0, 0, 0))
        for co, m, i, d in s.tree.find_nearest_range(q, .006): out += m*(.0065-d)
        return out.normalized() if out.length > 1e-6 else n

    def plate(s, name, at, way, up, outline, ma, lift=.0011, rim=.0013, fine=.0115, b=0):
        """A cover laid on it: `outline` in metres about `at`, across and up as one looks along `way`."""
        w = D(*way).normalized(); u = D(*up); u = (u-w*u.dot(w)).normalized(); r = w.cross(u).normalized()
        ps = _dense(outline, fine)
        inner = _inset(ps, rim)
        flat = list(inner)
        x0, x1, y0, y1 = min(p[0] for p in inner), max(p[0] for p in inner), min(p[1] for p in inner), max(p[1] for p in inner)
        nx, ny = max(1, int((x1-x0)/fine)), max(1, int((y1-y0)/fine))
        for j in range(ny+1):
            for i in range(nx+1):
                q = (x0+(x1-x0)*(i+.5*(j % 2))/nx, y0+(y1-y0)*j/ny)
                if _within(q, inner) and min((q[0]-e[0])**2+(q[1]-e[1])**2 for e in inner) > (fine*.55)**2: flat.append(q)
        got = delaunay_2d_cdt([V(p) for p in flat], [(i, (i+1) % len(inner)) for i in range(len(inner))], [], 0, 1e-7)
        n = len(inner)
        tris = [t for t in got[2] if _within(tuple(sum((got[0][k] for k in t), V((0, 0)))/len(t)), inner)]
        def on(p, h):
            o = D(*at)+r*p[0]+u*p[1]
            q, m = s._cast(o, w)
            return q+m*h
        vs = [on(p, lift) for p in got[0]]
        base = len(vs)
        rows = [(ps, lift*.55), (ps, -.0012)]
        # the rolled edge, and the wall that goes down into the joint
        order = [min(range(len(got[0])), key=lambda k: (got[0][k]-V(p)).length_squared) for p in inner]
        for loop, h in rows: vs += [on(p, h) for p in loop]
        f = [tuple(t) for t in tris]
        for i in range(n):
            k = (i+1) % n
            f += [(order[i], order[k], base+k, base+i), (base+i, base+k, base+n+k, base+n+i)]
        ob = mesh(name, vs, f, ma, sm=False, fix=True)
        me = ob.data
        nr = V((0, 0, 0))
        for p in me.polygons: p.use_smooth = True; nr += p.normal*p.area
        if nr.dot(w) > 0: me.flip_normals()
        return ob

    def _cast(s, o, w):
        got = s.tree.ray_cast(o-w*.12, w, .3)
        if got[0] is None: got = s.tree.find_nearest(o)
        q, m = got[0], V(s._round(got[0], got[1]))
        return q, m if m.dot(w) < 0 else -m

    def bolt(s, at, way, r=.0035, ma='steel', deep=True, lift=.0008):
        q, n = s._cast(D(*at), D(*way).normalized())
        screw(q+n*lift, n, r, ma, deep)


def _dense(loop, step):
    out = []
    for a, b in zip(loop, loop[1:]+loop[:1]):
        n = max(1, round(math.hypot(b[0]-a[0], b[1]-a[1])/step))
        out += [(lerp(a[0], b[0], k/n), lerp(a[1], b[1], k/n)) for k in range(n)]
    return out


def _within(q, loop):
    hit = False
    for (x0, y0), (x1, y1) in zip(loop, loop[1:]+loop[:1]):
        if (y0 > q[1]) != (y1 > q[1]) and q[0] < x0+(q[1]-y0)*(x1-x0)/(y1-y0): hit = not hit
    return hit


def _inset(loop, by):
    n = len(loop)
    area = sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(loop, loop[1:]+loop[:1]))
    out = []
    for i in range(n):
        a, p, b = V(loop[i-1]), V(loop[i]), V(loop[(i+1) % n])
        t = ((p-a).normalized()+(b-p).normalized())
        t = t.normalized() if t.length > 1e-6 else (b-p).normalized()
        q = V((-t.y, t.x))*(by if area > 0 else -by)
        out.append((p.x+q.x, p.y+q.y))
    return out


def rounded(ps, r, n=5):
    """The corners of a loop taken off by curves."""
    out = []
    for a, p, b in zip(ps[-1:]+ps[:-1], ps, ps[1:]+ps[:1]):
        a, p, b = V((*a, 0)), V((*p, 0)), V((*b, 0))
        u0, u1 = p+(a-p)*min(.46, r/(a-p).length), p+(b-p)*min(.46, r/(b-p).length)
        for k in range(n+1):
            q = k/n
            out.append(tuple((u0*(1-q)**2+p*2*q*(1-q)+u1*q*q)[:2]))
    return out


def tube(name, pts, r, ma, n=14, step=.014, b=0, cap=True):
    """A bent tube, told in the game's axes; r: how thick, or that for each place."""
    rr = r if isinstance(r, (list, tuple)) else [r]*len(pts)
    rows = curve([(*p, q) for p, q in zip(pts, rr)], step)
    ring, prev = [], None
    for i, q in enumerate(rows):
        t = V(rows[min(i+1, len(rows)-1)][:3])-V(rows[max(i-1, 0)][:3])
        t = D(*t).normalized()
        s = (prev-t*prev.dot(t)) if prev else (X-t*X.dot(t) if abs(t.x) < .9 else Y-t*Y.dot(t))
        s = s.normalized(); prev = s
        u = t.cross(s); c = D(*q[:3])
        ring.append([c+s*(q[3]*cos(tau*k/n))+u*(q[3]*sin(tau*k/n)) for k in range(n)])
    return loft(name, ring, ma, b, sm=True, cap=cap)


def lathe(name, at, way, profile, ma, n=48):
    return turn(name, D(*at), D(*way), profile, ma, n)


def bead(name, at, way, r, ma='steel', size=.0021, n=None):
    """A weld round a tube: coins laid one over the other."""
    n = n or max(18, int(tau*r/.0032))
    w = D(*way).normalized()
    a = (X-w*X.dot(w) if abs(w.x) < .8 else Y-w*Y.dot(w)).normalized(); b = w.cross(a)
    rings = []
    for i in range(n*3):
        t = tau*i/(n*3)
        fat = size*(.80+.34*abs(cos(pi*i/3)))
        c = D(*at)+(a*cos(t)+b*sin(t))*r
        o = a*cos(t)+b*sin(t)
        rings.append([c+o*(fat*cos(tau*k/6))+w*(fat*1.25*sin(tau*k/6)) for k in range(6)])
    return loft(name, rings, ma, sm=True, loop=True)
