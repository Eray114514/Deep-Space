"""Bake IBEX and write it out for tools/blender/ibex/pack.mjs.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/ibex/export.py -- [--samples n]

One mesh per piece that moves on its own. As with the rover (../rover/export.py) nothing
about colour is stored: every corner has PAINT = (plate tone, finish number, light let in,
wear) and GLOW = how much of four groups of lamps reaches it.
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import json
import zlib
from bike import *
import palette
palette.install()
paints()
sys.path.insert(0, str(ROOT/'tools/blender'))
from halcyon import bake

args = sys.argv[sys.argv.index('--')+1:]
SAMPLES = int(args[args.index('--samples')+1]) if '--samples' in args else 96
OUT = ROOT/'test-results/ibex1/raw'
OUT.mkdir(parents=True, exist_ok=True)
GROUPS = [('plume',), ('lamp',), ('lamp red',), ('ice', 'white', 'lamp warm')]
SMALL = .022                             # pieces under this are left out from afar
build()
dg = bpy.context.evaluated_depsgraph_get()
finishes, nodes = [], {}


def finish(ob, slot):
    k = ob.material_slots[slot].material.name.split('.0')[0]
    if k not in finishes: finishes.append(k)
    return finishes.index(k)


def take(ob, matrix):
    """An object as plain arrays, in the frame that matrix leads to."""
    e = ob.evaluated_get(dg)
    me = e.to_mesh()
    if me is None or not me.polygons:
        e.to_mesh_clear(); return None
    nv, nl, np_ = len(me.vertices), len(me.loops), len(me.polygons)
    co = np.empty(nv*3, np.float32); me.vertices.foreach_get('co', co)
    vi = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', vi)
    nr = np.empty(nl*3, np.float32); me.corner_normals.foreach_get('vector', nr)
    ct = np.empty(np_, np.int32); me.polygons.foreach_get('loop_total', ct)
    mi = np.empty(np_, np.int32); me.polygons.foreach_get('material_index', mi)
    R = np.array(matrix, np.float32)
    co = co.reshape(-1, 3) @ R[:3, :3].T+R[:3, 3]
    nr = nr.reshape(-1, 3) @ np.linalg.inv(R[:3, :3])
    nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-9)
    size = float((co.max(0)-co.min(0)).max())
    tint = np.full(nl, (zlib.crc32((ob.name.split('.')[0]+'%.2f %.2f %.2f' % tuple(co[0])).encode()) % 997)/996, np.float32)
    idx = np.array([finish(ob, i) for i in range(max(1, len(ob.material_slots)))], np.int32)
    e.to_mesh_clear()
    return dict(co=co, vi=vi, nr=nr, ct=ct, fin=idx[np.clip(mi, 0, len(idx)-1)], tint=tint, small=size < SMALL or ob.type == 'FONT' or ob.name.startswith('Stencil'))


def merge(name, pieces):
    """Pieces to one mesh; normals and tone ride along as corner colours."""
    pieces = [p for p in pieces if p]
    base, vis = 0, []
    for p in pieces: vis.append(p['vi']+base); base += len(p['co'])
    cat = lambda k: np.concatenate([p[k] for p in pieces])
    co, vi, ct, fin = cat('co'), np.concatenate(vis), cat('ct'), cat('fin')
    small = np.concatenate([np.full(len(p['vi']), p['small']) for p in pieces]).astype(np.float32)
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(co)); me.vertices.foreach_set('co', co.ravel())
    me.loops.add(len(vi)); me.loops.foreach_set('vertex_index', vi)
    me.polygons.add(len(ct)); me.polygons.foreach_set('loop_start', np.concatenate([[0], np.cumsum(ct)[:-1]]).astype(np.int32))
    for k in finishes: me.materials.append(M[k])
    me.polygons.foreach_set('material_index', fin); me.polygons.foreach_set('use_smooth', np.ones(len(ct), bool))
    n = me.color_attributes.new('N', 'FLOAT_COLOR', 'CORNER'); n.data.foreach_set('color', np.concatenate([cat('nr')*.5+.5, cat('tint')[:, None]], 1).ravel())
    u = me.color_attributes.new('U', 'FLOAT_COLOR', 'CORNER'); u.data.foreach_set('color', np.stack([small, small, small, np.ones_like(small)], 1).ravel())
    me.update(calc_edges=True)
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.to_mesh(me); bm.free()
    return me


def corners(me, layer):
    d = np.empty(len(me.loops)*4, np.float32); me.color_attributes[layer].data.foreach_get('color', d); return d.reshape(-1, 4)


def wear(me, gain=2.4):
    """How far a corner stands proud of the faces round it: where paint goes first."""
    n = len(me.vertices)
    co = np.empty(n*3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    vn = np.empty(n*3, np.float32); me.vertex_normals.foreach_get('vector', vn); vn = vn.reshape(-1, 3)
    ed = np.empty(len(me.edges)*2, np.int32); me.edges.foreach_get('vertices', ed); a, b = ed.reshape(-1, 2).T
    d = co[b]-co[a]; d /= np.maximum(np.linalg.norm(d, axis=1), 1e-9)[:, None]
    acc = np.bincount(a, (vn[a]*d).sum(1), n)-np.bincount(b, (vn[b]*d).sum(1), n)
    w = np.clip(-acc/np.maximum(1, np.bincount(a, minlength=n)+np.bincount(b, minlength=n))*gain, 0, 1)
    vi = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', vi)
    return w[vi].astype(np.float32)


pivots = {o['pivot']: o.matrix_world.copy() for o in SC.objects if 'pivot' in o}
for label, pivot in pivots.items():
    inv = pivot.inverted()
    nodes[label] = merge(label, [take(o, inv @ o.matrix_world) for o in SC.objects if o.type in ('MESH', 'CURVE', 'FONT') and o.get('part') == label])
places = assembled()
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
stand = {}
for label, me in nodes.items():
    N = corners(me, 'N'); nr = N[:, :3]*2-1; nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-9); me.normals_split_custom_set(nr.tolist())
for label, m in places:
    o = bpy.data.objects.new(label, nodes[label]); o.matrix_world = m; SC.collection.objects.link(o); stand.setdefault(label, []).append(o)
print('scene', len(bpy.data.objects), 'drawn', sum(len(nodes[k].polygons) for k, _ in places), flush=True)

bake.setup(SC, SAMPLES)
SC.render.bake.margin = 0
sky = SC.world.node_tree.nodes['Background']; sky.inputs[0].default_value = (1, 1, 1, 1)
lit = {}
for m in bpy.data.materials:
    if not m.use_nodes: continue
    for node in m.node_tree.nodes:
        if node.type == 'BSDF_PRINCIPLED':
            node.inputs['Metallic'].default_value = 0; lit[m.name] = node.inputs['Emission Strength']; node.inputs['Emission Strength'].default_value = 0
            if m.name in ('plume', 'ice', 'white', 'lamp warm'): node.inputs['Emission Color'].default_value = (.8, .9, 1, 1)
            for link in list(node.inputs['Normal'].links): m.node_tree.links.remove(link)
g = bpy.data.meshes.new('ground'); g.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)]); mat('ground', 'b8b0a4', 0, 1); g.materials.append(M['ground'])
SC.collection.objects.link(bpy.data.objects.new('ground', g))

# (baked where it is drawn as it was made, not where its reflection is)
pick = lambda label: next((o for o in stand[label] if o.matrix_world.determinant() > 0), stand[label][0])
got = {k: np.zeros((len(v.loops), 5), np.float32) for k, v in nodes.items()}
for run in range(1+len(GROUPS)):
    sky.inputs[1].default_value = 1 if run == 0 else 0
    for k, s in lit.items(): s.default_value = 6 if run and k in GROUPS[run-1] else 0
    for label, me in nodes.items():
        ob = pick(label)
        alone = label == 'wheel'                       # it turns, and may not carry a shadow round
        if alone and run: continue
        if alone:
            for o in SC.objects: o.hide_render = o is not ob
        d = bake._share(me, bake._bake(ob, 'T', 'DIFFUSE', {'DIRECT', 'INDIRECT'}))[:, :3].mean(1)
        me.color_attributes.remove(me.color_attributes['T'])
        got[label][:, run] = np.clip(bake._fair(me, d.astype(np.float32), 1, .4), 0, None)
        if alone:
            for o in SC.objects: o.hide_render = False
    print('pass', run, {k: round(float(v[:, run].mean()), 3) for k, v in got.items()}, flush=True)

# design (nose -Y, up Z) to game (nose -Z, up Y): half a turn, no mirror
TURN = Matrix(((-1, 0, 0, 0), (0, 0, 1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
game = lambda a: np.stack([-a[:, 0], a[:, 2], a[:, 1]], 1)
RANGE = np.array([max([float(np.percentile(v[:, g+1], 99.7)) for v in got.values()]+[1e-4]) for g in range(len(GROUPS))], np.float32)
head = dict(name='ibex', finishes=finishes, range=[round(float(v), 5) for v in RANGE], groups=[list(g) for g in GROUPS], meshes=[],
            places=[dict(part=k, matrix=[c for col in (TURN @ m @ TURN.inverted()).transposed() for c in col]) for k, m in places])
blob = bytearray()


def put(a):
    global blob
    o = len(blob); blob += a.tobytes(); return o


for label, me in nodes.items():
    nl = len(me.loops)
    vi = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', vi)
    co = np.empty(len(me.vertices)*3, np.float32); me.vertices.foreach_get('co', co)
    fin = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('material_index', fin); fin = np.repeat(fin, 3)
    N, small = corners(me, 'N'), corners(me, 'U')[:, 0] > .5
    pos, nrm = game(co.reshape(-1, 3)[vi]).astype(np.float32), game(N[:, :3]*2-1).astype(np.float32)
    paint = np.stack([N[:, 3]*255, fin, np.clip(got[label][:, 0], 0, 1)*255, wear(me)*255], 1).round().clip(0, 255).astype(np.uint8)
    glow = (np.sqrt(np.clip(got[label][:, 1:]/RANGE, 0, 1))*255).round().astype(np.uint8)
    for suffix, keep in (('', ~small), ('.fine', small)):
        if keep.any(): head['meshes'].append(dict(name=label+suffix, count=int(keep.sum()), position=put(pos[keep]), normal=put(nrm[keep]), paint=put(paint[keep]), glow=put(glow[keep])))
(OUT/'ibex.bin').write_bytes(blob)
(OUT/'ibex.json').write_text(json.dumps(head))
print('wrote', len(blob), [(m['name'], m['count']//3) for m in head['meshes']], finishes, flush=True)
