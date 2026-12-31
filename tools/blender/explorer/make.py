"""Turns the fields of a module into meshes, remembering what has not changed."""
import hashlib, importlib, inspect, os, pickle, sys, time
import bpy
import numpy as np
import field

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.environ.get('EXPLORER_CACHE') or os.path.join(HERE, '..', '..', '..', 'test-results', 'explorer-cache')


def reduce(v, f, target):
    me = bpy.data.meshes.new('t')
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.astype(np.float32).ravel())
    me.loops.add(len(f) * 3)
    me.loops.foreach_set('vertex_index', f.astype(np.int32).ravel())
    me.polygons.add(len(f))
    me.polygons.foreach_set('loop_start', np.arange(0, len(f) * 3, 3, dtype=np.int32))
    me.update(calc_edges=True)
    ob = bpy.data.objects.new('t', me)
    bpy.context.scene.collection.objects.link(ob)
    m = ob.modifiers.new('d', 'DECIMATE')
    m.ratio = min(1, target / max(1, len(f)))
    m.use_collapse_triangulate = True
    done = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    done.calc_loop_triangles()
    v2 = np.empty(len(done.vertices) * 3, np.float32)
    done.vertices.foreach_get('co', v2)
    f2 = np.empty(len(done.loop_triangles) * 3, np.int32)
    done.loop_triangles.foreach_get('vertices', f2)
    ob.to_mesh_clear()
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    return v2.reshape(-1, 3), f2.reshape(-1, 3).astype(np.int64)


# What is looked at first gets more of the triangles.
FINE = {'helmet-shell': 1.7, 'helmet-band': 1.7, 'helmet-visor': 1.3, 'helmet-rail': 1.4, 'chest-plate': 1.6, 'pauldron': 1.8, 'pauldron-lame': 1.5, 'collar': 1.7, 'tank': 1.5, 
        'gauntlet': 1.4, 'gauntlet-under': 1.5, 'wrist-ring': 1.8, 'neck-ring': 1.6, 'belt-buckle': 1.6, 'knee': 1.4, 'thigh-plate': 1.3, 'shin': 1.3, 'boot-shell': 1.3, 'pack-side': 1.3, 'pack-cover': 1.4, 'pack-keel': 1.3, 'tank-cowl': 1.3, 'tank-hood': 1.4, 'chest-panel': 1.4}


# What is machined or moulded keeps its edges (crisp.py); what is sewn or cast is let round off.
HARD = ('pearl', 'petrol', 'sand', 'graphite', 'orange', 'titanium', 'lamp')


def build(p, detail=1.):
    fn = p['fn']
    if p['material'] in HARD:
        import crisp
        r = crisp.carve(fn, p['lo'], p['hi'], min(p['h'], .0009), int(p['tris'] * detail * p['fine']))
        return dict(r, raw=0)
    v, f = field.mesh(fn, p['lo'], p['hi'], p['h'])
    v = field.settle(fn, v, 2)
    raw = len(f)
    v, f = reduce(v, f, p['tris'] * detail * p['fine'])
    v = field.settle(fn, v, 1, .0004)
    # drop what decimation folded over
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    g = np.cross(b - a, c - a)
    ok = np.linalg.norm(g, axis=1) > 1e-10
    f = f[ok]
    n = field.shading(fn, v, f)
    out, into = field.edges(fn, v, field.normals(fn, v))
    return dict(v=v, f=f, n=n, wear=out, dirt=into, raw=raw)


def mirrored(r):
    """A right side with its left one after it."""
    v, n, f = r['v'], r['n'], r['f']
    m = np.array([-1, 1, 1], np.float32)
    k = len(v)
    return dict(r, v=np.concatenate([v, v * m]), n=np.concatenate([n, n * m]), f=np.concatenate([f, f[:, ::-1] + k]),
                wear=np.tile(r['wear'], 2), dirt=np.tile(r['dirt'], 2), first=len(f), half=k)


def parts(module, only=None, detail=1.):
    mod = importlib.import_module(module)
    os.makedirs(CACHE, exist_ok=True)
    import soma
    shared = inspect.getsource(field) + inspect.getsource(build) + inspect.getsource(soma)
    # a part is remade when the module's shared text or its own changes
    whole = inspect.getsource(mod)
    own = {k: inspect.getsource(p['fn']) for k, p in mod.PARTS.items()}
    common = whole
    for s in own.values():
        common = common.replace(s, '')
    for key, fn in getattr(mod, 'MADE', {}).items():
        if not only or any(o in key for o in only):
            yield key, fn(detail)
    for key, p in mod.PARTS.items():
        if only and not any(o in key for o in only):
            continue
        p = dict(p, fine=FINE.get(key, 1))
        tag = hashlib.sha1((shared + common + own[key] + str(detail * p['fine'])).encode()).hexdigest()[:16]
        path = os.path.join(CACHE, f'{key}-{tag}.pkl')
        if os.path.exists(path):
            r = pickle.load(open(path, 'rb'))
        else:
            t = time.time()
            r = build(p, detail)
            r.update({k: x for k, x in p.items() if k != 'fn'})
            pickle.dump(r, open(path, 'wb'))
            print(f"{key}: {r['raw']} -> {len(r['f'])} in {time.time() - t:.1f}s", flush=True)
        if p.get('flip'):
            m = np.array([-1, 1, 1], np.float32)
            r = dict(r, v=r['v'] * m, n=r['n'] * m, f=r['f'][:, ::-1], flip=True)
        elif p.get('mirror'):
            r = mirrored(r)
        yield key, r
