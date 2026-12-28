"""Bake ARGALI, STORK or what is worn on snow (slope) and write it out for tools/blender/pack-rover.mjs.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/rover/export.py -- argali|stork|slope [--samples n]

One mesh per piece that moves on its own. Nothing about colour is stored: every
corner has PAINT = (plate tone, finish number, light let in, wear) and GLOW =
how much of four groups of lamps reaches it. src/rover/finishes.js has the rest.
"""
import sys
import json
import zlib
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from form import *
import form
import numpy as np
import palette
palette.install()
import body, wheels, fittings
from palette import clear

args = sys.argv[sys.argv.index('--')+1:]
WHAT = args[0]
SAMPLES = int(args[args.index('--samples')+1]) if '--samples' in args else 160
OUT = ROOT/'test-results/rover/raw'
OUT.mkdir(parents=True, exist_ok=True)
CAR, SLOPE = WHAT == 'argali', WHAT == 'slope'

if CAR:
    frames = body.build()
    wheels.build()
    fittings.build(frames)
    import cabin
    cabin.build()
elif SLOPE:
    import slope
    slope.paints()
    slope.build()
else:
    mat('clear', 'dfe8ee', 0, .04)
    clear(M['clear'], (.94, .96, .97))
    import hoist
    hoist.build()

# Lamps in four groups; each corner stores what reaches it from every one.
GROUPS = [('strip', 'lamp warm'), ('screen', 'LCD dark', 'backlit'), ('lamp',), ('lamp red',)] if CAR else [('plume', 'flame'), ('lamp warm',) if SLOPE else ('lamp',), ('lamp red',), ('lamp green', 'lamp amber')]
SMALL = .085 if CAR else .03 if SLOPE else .13           # pieces under this are left out from afar
CLEAR = ('glass', 'clear')

print('built', len(bpy.data.objects), flush=True)
dg = bpy.context.evaluated_depsgraph_get()
finishes = []


# Sheets with no thickness that are seen from behind as well: the game draws the front of a face only.
BACKED = ('Glazing | border', 'Glazing | seal', 'Housing | liner', 'Housing | inner wall', 'Roof | soffit')
backed = lambda name: (lambda k: k in BACKED or k.endswith('| pocket') or k.endswith('| pocket floor'))(name.split('.')[0])


def finish(ob, slot):
    m = ob.material_slots[slot].material if slot < len(ob.material_slots) else None
    k = m.name.split('.0')[0] if m else 'graphite'
    if k not in finishes:
        finishes.append(k)
    return finishes.index(k)


def take(ob, matrix):
    """An object as plain arrays, in the frame that matrix leads to."""
    e = ob.evaluated_get(dg)
    me = e.to_mesh()
    if me is None or not me.polygons:
        e.to_mesh_clear()
        return None
    nv, nl, np_ = len(me.vertices), len(me.loops), len(me.polygons)
    co = np.empty(nv*3, np.float32); me.vertices.foreach_get('co', co)
    vi = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', vi)
    nr = np.empty(nl*3, np.float32); me.corner_normals.foreach_get('vector', nr)
    st = np.empty(np_, np.int32); me.polygons.foreach_get('loop_start', st)
    ct = np.empty(np_, np.int32); me.polygons.foreach_get('loop_total', ct)
    mi = np.empty(np_, np.int32); me.polygons.foreach_get('material_index', mi)
    R = np.array(matrix, np.float32)
    co = co.reshape(-1, 3) @ R[:3, :3].T+R[:3, 3]
    nr = nr.reshape(-1, 3) @ np.linalg.inv(R[:3, :3])
    nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-9)
    size = float((co.max(0)-co.min(0)).max())
    tint = np.full(nl, (zlib.crc32((ob.name.split('.')[0]+'%.2f %.2f %.2f' % tuple(co[0])).encode()) % 997)/996, np.float32)
    if 'Color' in me.color_attributes and ob.type == 'MESH':
        ca = me.color_attributes['Color']
        n = nl if ca.domain == 'CORNER' else nv
        d = np.empty(n*4, np.float32); ca.data.foreach_get('color', d)
        d = d.reshape(-1, 4)[:, 0]
        tint = d if n == nl else d[vi]
    uv = np.zeros((nl, 2), np.float32)
    if me.uv_layers:
        d = np.empty(nl*2, np.float32)
        (me.uv_layers.get('UVMap') or me.uv_layers[0]).data.foreach_get('uv', d)
        uv = d.reshape(-1, 2)
    if np.linalg.det(R[:3, :3]) < 0:
        order = np.concatenate([np.arange(s+c-1, s-1, -1) for s, c in zip(st, ct)])
        vi, nr, tint, uv = vi[order], nr[order], tint[order], uv[order]
    idx = np.array([finish(ob, i) for i in range(max(1, len(ob.material_slots)))], np.int32)
    fin = idx[np.clip(mi, 0, len(idx)-1)]
    if backed(ob.name):
        vn = np.zeros((nv, 3), np.float32)
        np.add.at(vn, vi, nr)
        vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-9)
        order = np.concatenate([np.arange(s+c-1, s-1, -1) for s, c in zip(st, ct)])
        co, vi, nr = np.concatenate([co, co-vn*.0015]), np.concatenate([vi, vi[order]+nv]), np.concatenate([nr, -nr[order]])
        tint, uv, ct, fin = np.concatenate([tint, tint[order]]), np.concatenate([uv, uv[order]]), np.concatenate([ct, ct]), np.concatenate([fin, fin])
    e.to_mesh_clear()
    return dict(co=co, vi=vi, nr=nr, ct=ct, fin=fin, tint=tint, uv=uv, small=size < SMALL or ob.type == 'FONT')


def merge(name, pieces):
    """Pieces to one Blender mesh; normals and tone ride along as corner colours."""
    pieces = [p for p in pieces if p]
    base, vis = 0, []
    for p in pieces:
        vis.append(p['vi']+base)
        base += len(p['co'])
    cat = lambda k: np.concatenate([p[k] for p in pieces])
    co, vi, ct, fin = cat('co'), np.concatenate(vis), cat('ct'), cat('fin')
    small = np.concatenate([np.full(len(p['ct']), p['small']) for p in pieces])
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(co)); me.vertices.foreach_set('co', co.ravel())
    me.loops.add(len(vi)); me.loops.foreach_set('vertex_index', vi)
    me.polygons.add(len(ct))
    me.polygons.foreach_set('loop_start', np.concatenate([[0], np.cumsum(ct)[:-1]]).astype(np.int32))
    for k in finishes:
        me.materials.append(M[k] if k in M else bpy.data.materials[k])
    me.polygons.foreach_set('material_index', fin)
    me.polygons.foreach_set('use_smooth', np.ones(len(ct), bool))
    n = me.color_attributes.new('N', 'FLOAT_COLOR', 'CORNER')
    n.data.foreach_set('color', np.concatenate([cat('nr')*.5+.5, cat('tint')[:, None]], 1).ravel())
    u = me.color_attributes.new('U', 'FLOAT_COLOR', 'CORNER')
    u.data.foreach_set('color', np.concatenate([cat('uv'), np.repeat(small, ct)[:, None], np.ones((len(vi), 1))], 1).astype(np.float32).ravel())
    me.update(calc_edges=True)
    return me


def refine(me, longest):
    """Triangles, with enough corners on a flat plate to carry the baked light."""
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    for _ in range(4):
        far = [e for e in bm.edges if e.calc_length() > longest and max((f.calc_area() for f in e.link_faces), default=0) > .0012]
        if not far:
            break
        bmesh.ops.subdivide_edges(bm, edges=far, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(me)
    bm.free()


def corners(me, layer):
    d = np.empty(len(me.loops)*4, np.float32)
    me.color_attributes[layer].data.foreach_get('color', d)
    return d.reshape(-1, 4)


def wear(me, gain=2.4):
    """How far a corner stands proud of the faces round it: where paint goes first."""
    n = len(me.vertices)
    co = np.empty(n*3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    vn = np.empty(n*3, np.float32); me.vertex_normals.foreach_get('vector', vn); vn = vn.reshape(-1, 3)
    ed = np.empty(len(me.edges)*2, np.int32); me.edges.foreach_get('vertices', ed); a, b = ed.reshape(-1, 2).T
    d = co[b]-co[a]
    L = np.maximum(np.linalg.norm(d, axis=1), 1e-9)
    d /= L[:, None]
    acc = np.bincount(a, (vn[a]*d).sum(1), n)-np.bincount(b, (vn[b]*d).sum(1), n)
    deg = np.maximum(1, np.bincount(a, minlength=n)+np.bincount(b, minlength=n))
    w = np.clip(-acc/deg*gain, 0, 1)
    vi = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', vi)
    # it belongs to the rolled edge, not to the wide face behind it
    c = co[vi].reshape(-1, 3, 3)
    side = np.linalg.norm(c-np.roll(c, -1, 1), axis=2).max(1)
    area = np.linalg.norm(np.cross(c[:, 1]-c[:, 0], c[:, 2]-c[:, 0]), axis=1)
    k = np.minimum(1, .016/np.maximum(area/np.maximum(side, 1e-7), .016))**2
    return (w[vi]*np.repeat(k, 3)).astype(np.float32)


# ---- gather ----------------------------------------------------------------
nodes = {}                             # name -> (mesh, frame matrix)
CRYSTAL = {'dial crystal', 'LCD crystal'}      # covers of the dials: too thin to see, and dark to the bake
hidden = {o for o in bpy.data.objects if o.hide_render or any(m.material and m.material.name in CRYSTAL for m in o.material_slots)}
places = []


def shapes(objects):
    return [o for o in objects if o.type in ('MESH', 'CURVE', 'FONT') and o not in hidden]


def world(o):
    # a piece nobody has put in the scene is never evaluated, and its matrix_world stays where it was made
    m = o.matrix_basis.copy()
    while o.parent:
        m = o.parent.matrix_basis @ o.matrix_parent_inverse @ m
        o = o.parent
    return m


for label, col in wheels.PARTS.items():
    nodes[label] = (merge(label, [take(o, world(o)) for o in shapes(col.all_objects)]), I.copy())
pivots = {o['pivot']: o for o in SC.objects if 'pivot' in o}
for label, pivot in pivots.items():
    inv = pivot.matrix_world.inverted()
    nodes[label] = (merge(label, [take(o, inv @ o.matrix_world) for o in shapes(SC.objects) if o.get('part') == label]), pivot.matrix_world.copy())
still = [o for o in shapes(SC.objects) if 'part' not in o]
if CAR:
    shell = set(C['body'].all_objects)
    nodes['body'] = (merge('body', [take(o, o.matrix_world) for o in still if o in shell]), I.copy())
    nodes['cabin'] = (merge('cabin', [take(o, o.matrix_world) for o in still if o not in shell]), I.copy())
elif not SLOPE:
    nodes['body'] = (merge('body', [take(o, o.matrix_world) for o in still]), I.copy())
for o in SC.objects:
    if o.instance_type == 'COLLECTION' and o.instance_collection:
        places.append((o.instance_collection.name, o.matrix_world.copy()))
for label, pivot in pivots.items():
    places.append((label, pivot.matrix_world.copy()))
if SLOPE:
    places += slope.extra(pivots)
print('nodes', {k: len(v[0].polygons) for k, v in nodes.items()}, flush=True)

# ---- the scene again, out of the merged pieces ------------------------------
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
stand = {}
for label, (me, frame) in nodes.items():
    refine(me, {'body': .16, 'cabin': .13, 'door': .13, 'wheel': 9}.get(label, .05 if SLOPE else .20))
    vi = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', vi)
    N = corners(me, 'N')
    nr = N[:, :3]*2-1
    nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-9)
    N[:, :3] = nr*.5+.5
    me.color_attributes['N'].data.foreach_set('color', N.ravel())
    me.normals_split_custom_set(nr.tolist())
    me['wear'] = 0
    if label in ('body', 'cabin'):
        stand[label] = [bpy.data.objects.new(label, me)]
        SC.collection.objects.link(stand[label][0])
for label, m in places:
    o = bpy.data.objects.new(label, nodes[label][0])
    o.matrix_world = m
    SC.collection.objects.link(o)
    stand.setdefault(label, []).append(o)
print('scene', len(bpy.data.objects), 'tris', sum(len(v[0].polygons) for v in nodes.values()), flush=True)

# ---- bake ------------------------------------------------------------------
sys.path.insert(0, str(ROOT/'tools/blender'))
from halcyon import bake
bake.setup(SC, SAMPLES)
SC.cycles.transparent_max_bounces = 24
SC.render.bake.margin = 0
sky = SC.world.node_tree.nodes['Background']
sky.inputs[0].default_value = (1, 1, 1, 1)
lit = {}
for m in bpy.data.materials:
    if not m.use_nodes:
        continue
    for node in m.node_tree.nodes:
        if node.type == 'BSDF_PRINCIPLED':
            node.inputs['Metallic'].default_value = 0
            lit[m.name] = (node.inputs['Emission Strength'], node.inputs['Emission Strength'].default_value)
            node.inputs['Emission Strength'].default_value = 0
            if m.name == 'screen':
                node.inputs['Emission Color'].default_value = (.7, .85, 1, 1)
            for link in list(node.inputs['Normal'].links):
                m.node_tree.links.remove(link)
if CAR:
    g = bpy.data.meshes.new('ground')
    g.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)])
    mat('ground', 'dcdcdc', 0, 1)
    g.materials.append(M['ground'])
    ground = bpy.data.objects.new('ground', g)
    SC.collection.objects.link(ground)


flames = []
if not CAR and not SLOPE:
    # what burns under the engines lights the machine far more than what glows in their throats
    mat('flame', 'ffffff', 0, 1, glow=5)
    node = next(n for n in M['flame'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    lit['flame'] = (node.inputs['Emission Strength'], 5)
    node.inputs['Emission Strength'].default_value = 0
    for s in SIDES:
        for way in SIDES:
            q = V((s*hoist.POD.x, way*hoist.POD.y, hoist.POD.z))
            rows = [[(q.x+r*cos(tau*k/20), q.y+r*sin(tau*k/20), q.z+z) for k in range(20)] for z, r in ((-.90, .24), (-1.6, .22), (-3.0, .10))]
            g = bpy.data.meshes.new('flame')
            g.from_pydata([v for r in rows for v in r], [], [(j*20+i, j*20+(i+1) % 20, j*20+20+(i+1) % 20, j*20+20+i) for j in range(2) for i in range(20)])
            g.materials.append(M['flame'])
            o = bpy.data.objects.new('flame', g)
            SC.collection.objects.link(o)
            flames.append(o)


def pick(label):
    """The one of a set that is baked: out of the way of its own copies, on the drawn side."""
    c = [o for o in stand[label] if o.matrix_world.determinant() > 0]
    c = [o for o in c if o.matrix_world.to_3x3().to_euler().z < 1] or c
    return sorted(c, key=lambda o: abs(o.matrix_world.translation.y-.85))[0]


def bake_pass(label, ob):
    me = ob.data
    ob.data = me
    d = bake._share(me, bake._bake(ob, 'T', 'DIFFUSE', {'DIRECT', 'INDIRECT'}))[:, :3].mean(1)
    me.color_attributes.remove(me.color_attributes['T'])
    return np.clip(bake._fair(me, d.astype(np.float32), 1, .4), 0, None)


got = {k: np.zeros((len(v[0].loops), 5), np.float32) for k, v in nodes.items()}
for k in nodes:
    if k not in stand:
        got[k][:, 0] = .8
for run in range(1+len(GROUPS)):
    sky.inputs[1].default_value = 1 if run == 0 else 0
    for o in flames:
        o.hide_render = run != 1
    for k, (s, v) in lit.items():
        s.default_value = 5 if run and k in GROUPS[run-1] else 0
    for label in nodes:
        if label not in stand:
            continue
        ob = pick(label)
        alone = label == 'wheel'
        if alone:
            for o in SC.objects:
                o.hide_render = o is not ob
        if run == 0 or not alone:
            got[label][:, run] = bake_pass(label, ob)
        if alone:
            for o in SC.objects:
                o.hide_render = False
    print('pass', run, {k: round(float(v[:, run].mean()), 3) for k, v in got.items()}, {k: round(float(np.percentile(v[:, run], 99)), 2) for k, v in got.items()}, flush=True)

# ---- write -----------------------------------------------------------------
# design (nose -Y, up Z) to game (nose -Z, up Y): half a turn, no mirror
TURN = Matrix(((-1, 0, 0, 0), (0, 0, 1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
game = lambda a: np.stack([-a[:, 0], a[:, 2], a[:, 1]], 1)
# each group by its own brightest corner, so that a dim lamp keeps its steps
RANGE = np.array([max([float(np.percentile(v[:, g+1], 99.8)) for v in got.values() if len(v)]+[1e-4]) for g in range(len(GROUPS))], np.float32)
if not CAR:                                  # the throats may burn out: what falls on the hull is what matters
    RANGE[0] = max(1e-4, float(np.percentile(got['board' if SLOPE else 'body'][:, 1], 99.7)))
print('range', RANGE, {k: [round(float(np.percentile(v[:, 1], q)), 3) for q in (50, 90, 99.5)] for k, v in got.items()}, flush=True)
head = dict(name=WHAT, finishes=finishes, range=[round(float(v), 5) for v in RANGE], groups=[list(g) for g in GROUPS], meshes=[],
            places=[dict(part=k, matrix=[c for col in (TURN @ m @ TURN.inverted()).transposed() for c in col]) for k, m in places])
if SLOPE:                                    # where the flames start and which way they go, each about its own piece
    head['points'] = {k: [[-v[0], v[2], v[1]] for v in q] if isinstance(q, list) else q for k, q in slope.points().items()}
blob = bytearray()


def put(a):
    global blob
    o = len(blob)
    blob += a.tobytes()
    return o


for label, (me, frame) in nodes.items():
    nl = len(me.loops)
    vi = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', vi)
    co = np.empty(len(me.vertices)*3, np.float32); me.vertices.foreach_get('co', co)
    fin = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('material_index', fin)
    fin = np.repeat(fin, 3)
    N, U = corners(me, 'N'), corners(me, 'U')
    small = U[:, 2] > .5
    pos, nrm = game(co.reshape(-1, 3)[vi]).astype(np.float32), game(N[:, :3]*2-1).astype(np.float32)
    paint = np.stack([N[:, 3]*255, fin, np.clip(got[label][:, 0], 0, 1)*255, wear(me)*255], 1).round().clip(0, 255).astype(np.uint8)
    glow = (np.sqrt(np.clip(got[label][:, 1:]/RANGE, 0, 1))*255).round().astype(np.uint8)
    glass = np.isin(fin, [finishes.index(k) for k in CLEAR if k in finishes])
    screen = fin == (finishes.index('screen') if 'screen' in finishes else -1)
    for suffix, keep in (('', ~small & ~glass & ~screen), ('.fine', small & ~glass & ~screen), ('.glass', glass), ('.screen', screen)):
        if not keep.any():
            continue
        head['meshes'].append(dict(name=label+suffix, count=int(keep.sum()), position=put(pos[keep]), normal=put(nrm[keep]),
                                   paint=put(paint[keep]), glow=put(glow[keep]), **(dict(uv=put(U[keep][:, :2].astype(np.float32))) if suffix == '.screen' else {})))
(OUT/(WHAT+'.bin')).write_bytes(blob)
(OUT/(WHAT+'.json')).write_text(json.dumps(head))
print('wrote', WHAT, len(blob), [(m['name'], m['count']//3) for m in head['meshes']], finishes, flush=True)
