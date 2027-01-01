"""Everything soft, by Blender's cloth solver: sheet, pillow, two quilts, coat, bag,
cushions, rug. Each piece starts flat or as it was sewn and falls, is lain on, is
pulled off: its folds come from what happened to it.

Results are kept in test-results/habitat1/cloth; `--cloth` or a missing file solves again.
All coordinates here are Blender's own, x = u, y = w, z = up.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np

from habplan import *

STORE = Path(__file__).resolve().parents[4] / 'test-results' / 'habitat1' / 'cloth'
FORCE = '--cloth' in sys.argv
TOP = BED_TOP


def get(name):
    """Points (n, 3) in game axes, faces, sheet coordinates per corner."""
    file = STORE / (name + '.npz')
    if FORCE and name not in _solved or not file.exists():
        STORE.mkdir(parents=True, exist_ok=True)
        _solve(name)
    d = np.load(file)
    p = d['pts']
    faces = np.split(d['loops'], np.cumsum(d['counts'])[:-1])
    faces, mark = [tuple(int(i) for i in f) for f in faces], d['mark']
    if name in ('off', 'over'):
        p = _clear(p, faces)
    if name == 'coat':
        p, mark = _tailor(p, mark)
    return np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1), faces, d['uv'], mark


_solved = set()


def _clear(p, faces):
    """The filling of a quilt does not go through its own folds, nor the sheet through the quilt.
    (The first half of the points is the cloth that was solved, the other half its other side.)"""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    n = len(p) // 2
    own = [f for f in faces if max(f) < n]
    q = [Vector(v) for v in p.tolist()]
    tree = BVHTree.FromPolygons(q[:n], own)
    for i in range(n):
        way = q[i + n] - q[i]; t = way.length
        if t < 1e-4:
            continue
        way /= t
        hit = tree.ray_cast(q[i] + way * .002, way, t + .004)
        if hit[0] is not None:
            q[i + n] = q[i] + way * max(.0008, min(t, (hit[3] + .002) * .42))
    s, sf, _, _ = get('sheet')
    under = BVHTree.FromPolygons([Vector((a, -c, b)) for a, b, c in s.tolist()], sf)
    push = np.zeros((n, 3))
    for i in range(n):
        for v in (q[i], q[i + n]):
            at, normal, _, d = under.find_nearest(v, .05)
            if at is None:
                continue
            out = (v - at).dot(normal)
            if out < .005 and (.005 - out) > np.linalg.norm(push[i]):
                push[i] = normal * (.005 - out)
    # what is pushed takes its neighbours along
    links = np.array([(a, b) for f in own for a, b in zip(f, f[1:] + f[:1])])
    for _ in range(6):
        total, count = np.zeros((n, 3)), np.zeros(n)
        np.add.at(total, links[:, 0], push[links[:, 1]]); np.add.at(count, links[:, 0], 1)
        total /= np.maximum(count, 1)[:, None]
        more = np.linalg.norm(total, axis=1) > np.linalg.norm(push, axis=1)
        push[more] = total[more]
    return np.array([v[:] for v in q], np.float32) + np.concatenate([push, push]).astype(np.float32)


def _tailor(p, mark):
    """The crown of each sleeve is let into the shoulder it hangs from."""
    p = p.copy()
    n, body = len(p) // 2, (NU + 1) * (NV + 1)
    trunk = p[:body]
    for s in range(2):
        first = body + s * MU * (MV + 1)
        move = np.zeros((MU, 3), np.float32)
        for i in range(MU):
            at = p[first + i]
            d = np.linalg.norm((trunk - at) * (1, 1, .7), axis=1)
            d[trunk[:, 2] < -.36] = 9
            to = trunk[int(np.argmin(d))]
            move[i] = to + np.array((-.006 * np.sign(at[0]), 0, -.003)) - at
        for j in range(11):
            k = (1 - j / 11) ** 2 * (1 + 2 * j / 11)
            for half in (0, n):
                a = half + first + j * MU
                p[a:a + MU] += move * k
    return p, mark


def _solve(name):
    main = bpy.context.window.scene if bpy.context.window else bpy.context.scene
    scene = bpy.data.scenes.new('Cloth')
    if bpy.context.window:
        bpy.context.window.scene = scene
    scene.render.fps = 25
    scene.gravity = (0, 0, -9.81)
    with bpy.context.temp_override(scene=scene, view_layer=scene.view_layers[0]):
        obj = {'sheet': sheet, 'pillow': pillow, 'over': over, 'off': off, 'coat': coat, 'bag': bag, 'rug': rug, 'cushion': cushion, 'seat': seat, 'throw': throw}[name](scene)
        _keep(name, scene, obj)
    if bpy.context.window:
        bpy.context.window.scene = main
    for o in list(scene.objects):
        bpy.data.objects.remove(o)
    bpy.data.scenes.remove(scene)
    _solved.add(name)
    print('HAB cloth', name, flush=True)


def _keep(name, scene, obj):
    deps = scene.view_layers[0].depsgraph
    deps.update()
    me = obj.evaluated_get(deps).to_mesh()
    pts = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', pts)
    pts = pts.reshape(-1, 3) @ np.array(obj.matrix_world.to_3x3()).T + np.array(obj.matrix_world.translation)
    loops = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', loops)
    counts = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('loop_total', counts)
    uv = np.zeros(len(me.loops) * 2, np.float32)
    if me.uv_layers:
        me.uv_layers[0].data.foreach_get('uv', uv)
    mark = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get('material_index', mark)
    np.savez_compressed(STORE / (name + '.npz'), pts=pts, loops=loops, counts=counts, uv=uv.reshape(-1, 2), mark=mark)


# ---------------------------------------------------------------- helpers

def mesh(scene, name, verts, faces, uv=None, mark=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], faces)
    if uv is not None:
        layer = me.uv_layers.new(name='Sheet')
        layer.data.foreach_set('uv', np.asarray([uv[i] for f in faces for i in f], np.float32).ravel())
    for _ in range(4):
        me.materials.append(None)
    if mark is not None:
        me.polygons.foreach_set('material_index', np.asarray(mark, np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(faces), bool))
    me.update()
    obj = bpy.data.objects.new(name, me)
    scene.collection.objects.link(obj)
    return obj


def lattice(x0, y0, x1, y1, z, nx, ny, wave=0.0):
    verts, uv = [], []
    for j in range(ny + 1):
        for i in range(nx + 1):
            x, y = x0 + (x1 - x0) * i / nx, y0 + (y1 - y0) * j / ny
            verts.append((x, y, z + wave * math.sin(x * 13.1 + y * 5.3) * math.sin(y * 11.7 - x * 3.1)))
            uv.append((x - x0, y - y0))
    faces = [(j * (nx + 1) + i, j * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i) for j in range(ny) for i in range(nx)]
    return verts, faces, uv


def wall(scene, lo, hi, friction=30, thick=.004):
    x, y, z = zip(lo, hi)
    v = [(x[i & 1], y[(i >> 1) & 1], z[(i >> 2) & 1]) for i in range(8)]
    f = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    return bounce(mesh(scene, 'Wall', v, f), friction, thick)


def bounce(obj, friction=30, thick=.004):
    obj.modifiers.new('Collision', 'COLLISION')
    c = obj.collision
    c.thickness_outer, c.thickness_inner, c.cloth_friction, c.damping = thick, .02, friction, .6
    return obj


def ball(scene, at, size, turn=(0, 0, 0), seg=24):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=1)
    me = bpy.data.meshes.new('Ball'); bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new('Ball', me); scene.collection.objects.link(obj)
    obj.location, obj.scale, obj.rotation_euler = at, size, turn
    return obj


# `mass` is that of one point of the mesh. Cloth that only falls may be as heavy as it likes; what is
# blown up (pillow, cushions) must weigh about what it does, or it lies there flat.
def solver(obj, mass=.18, tension=14, bend=.35, air=1.2, pin=None, pressure=None, shrink=0, self_=.008, quality=9, damp=4, plastic=False):
    m = obj.modifiers.new('Cloth', 'CLOTH')
    s, c = m.settings, m.collision_settings
    s.quality, s.mass, s.air_damping = quality, mass, air
    s.tension_stiffness = s.compression_stiffness = tension
    s.shear_stiffness, s.bending_stiffness = tension * .4, bend
    s.tension_damping = s.compression_damping = s.shear_damping = damp
    s.bending_damping = .6
    if pin:
        s.vertex_group_mass = pin
    if pressure is not None:
        s.use_pressure, s.uniform_pressure_force = True, pressure
    if shrink:
        s.shrink_min = s.shrink_max = shrink
    c.collision_quality, c.distance_min, c.friction = 4, .004, 12
    c.use_self_collision, c.self_distance_min, c.self_friction = self_ > 0, max(self_, .001), 8
    m.point_cache.frame_start, m.point_cache.frame_end = 1, 400
    return m


def group(obj, name, weights):
    g = obj.vertex_groups.new(name=name)
    for i, w in weights:
        g.add([i], w, 'REPLACE')
    return name


def run(scene, frames, each=None):
    for f in range(1, frames + 1):
        if each:
            each(f)
        scene.frame_set(f)


def freeze(scene, obj, smooth=1):
    """The state it is in becomes the mesh."""
    deps = scene.view_layers[0].depsgraph
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(deps), preserve_all_data_layers=True, depsgraph=deps)
    obj.modifiers.clear()
    obj.data = me
    if smooth:
        s = obj.modifiers.new('Smooth', 'SMOOTH'); s.factor, s.iterations = .35, smooth
    return obj


def thick(obj, by, rim=2, offset=1.0):
    m = obj.modifiers.new('Solid', 'SOLIDIFY')
    m.thickness, m.offset, m.use_even_offset, m.use_quality_normals = by, offset, False, True
    m.material_offset, m.material_offset_rim = 1, rim
    return m


def bed(scene, body=False, sheet=.004):
    """What lies under the bedclothes, and the walls beside them."""
    u0, w0, u1, w1 = BED
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = ((u0 + u1) / 2 + v.co.x * (u1 - u0), (w0 + w1) / 2 + v.co.y * (w1 - w0), TOP - .11 + v.co.z * .22)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=.035, segments=4, affect='EDGES')
    me = bpy.data.meshes.new('Mattress'); bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new('Mattress', me); scene.collection.objects.link(obj)
    bounce(obj, 40, sheet)
    wall(scene, (u0 - .3, w1 + .035, 0), (u1 + .5, w1 + .3, 2))
    wall(scene, (u1 + .012, w0 - .02, 0), (u1 + .06, w1 + .1, .98))
    wall(scene, (u0 - .3, w0 - .3, 0), (u0 + .0, w1 + .3, 1.6))
    wall(scene, (u0, w0 + .015, 0), (u1, w1, TOP - .26))
    wall(scene, (u0 - .5, w0 - 1.5, -.1), (u1 + .5, w1, 0))
    if body:
        y, z = 6.03, TOP
        for at, size in [((3.62, y, z + .10), (.24, .205, .125)), ((3.90, y, z + .095), (.22, .175, .110)), ((4.12, y, z + .095), (.17, .185, .105)),
                         ((4.36, y - .10, z + .085), (.27, .083, .083)), ((4.36, y + .09, z + .085), (.27, .083, .083)), ((4.72, y - .12, z + .070), (.25, .060, .062)), ((4.70, y + .11, z + .115), (.25, .060, .062)),
                         ((4.93, y - .14, z + .115), (.050, .048, .110)), ((4.915, y + .13, z + .120), (.052, .048, .115)), ((3.84, y - .27, z + .055), (.28, .046, .050)), ((3.80, y + .25, z + .055), (.27, .046, .050)),
                         ((4.52, y + .10, z + .135), (.085, .075, .075))]:
            bounce(ball(scene, at, size), 25)


# ---------------------------------------------------------------- pieces

def sheet(scene):
    """The fitted sheet: cut a little too large, drawn under the mattress."""
    bed(scene)
    u0, w0, u1, w1 = BED
    nx, ny = 132, 78
    skirt = .155
    v, f, uv = lattice(u0 - skirt, w0 - skirt, u1 + skirt, w1 + skirt, 0, nx, ny)
    pts, pins = [], []
    for i, (x, y, _) in enumerate(v):
        dx, dy = max(u0 + .0 - x, x - u1, 0), max(w0 - y, y - w1, 0)
        d = max(dx, dy)
        # at a corner there is more cloth than edge: it stands out as a fold
        out = .006 + .30 * min(dx, dy)
        cx = u0 - out * dx / max(d, 1e-6) if x < u0 else u1 + out * dx / max(d, 1e-6) if x > u1 else x
        cy = w0 - out * dy / max(d, 1e-6) if y < w0 else w1 + out * dy / max(d, 1e-6) if y > w1 else y
        pts.append((cx, cy, TOP + .004 - d))
        if d > skirt - .014:
            pins.append((i, 1.0))
    obj = mesh(scene, 'Sheet', pts, f, uv)
    solver(obj, mass=.14, tension=9, bend=.02, pin=group(obj, 'pin', pins), shrink=-.022, self_=0, quality=8)
    run(scene, 46)
    return freeze(scene, obj)


def bagged(scene, name, size, cells, z, belly=.004, mark=None):
    """Two sheets sewn round the edge, a little apart in the middle."""
    (w, d), (nx, ny) = size, cells
    v0, f0, uv0 = lattice(-w / 2, -d / 2, w / 2, d / 2, 0, nx, ny)
    index, verts, uv = {}, [], []
    for side in (1, -1):
        for k, (x, y, _) in enumerate(v0):
            i, j = k % (nx + 1), k // (nx + 1)
            rim = i in (0, nx) or j in (0, ny)
            if rim and side < 0:
                index[(side, k)] = index[(1, k)]
                continue
            index[(side, k)] = len(verts)
            verts.append((x, y, z + (0 if rim else side * belly))); uv.append((x + .7, y + .4))
    faces = [tuple(index[(1, i)] for i in q) for q in f0] + [tuple(index[(-1, i)] for i in reversed(q)) for q in f0]
    return mesh(scene, name, verts, faces, uv)


def pillow(scene):
    bed(scene)
    obj = bagged(scene, 'Pillow', (.42, .66), (54, 84), 0)
    obj.location = (3.245, 6.03, TOP + .10)
    head = bounce(ball(scene, (3.235, 6.05, TOP + .60), (.105, .082, .098)), 30)
    m = solver(obj, mass=.005, tension=70, bend=.10, pressure=4.6, self_=0, quality=9)
    m.settings.shrink_min = -.010

    def press(f):
        t = min(1, max(0, (f - 34) / 26))
        head.location.z = TOP + .60 - .435 * t * t * (3 - 2 * t)
        head.keyframe_insert('location', frame=f)
    for f in range(1, 100):
        press(f)
    run(scene, 84)
    return freeze(scene, obj)


# The solver keeps cloth this far from itself: it must stay well under the width of a mesh,
# or neighbours push each other apart and the quilt bursts.
NX, NY, KEEP = 98, 94, .006


def _quilt(scene, z, wave=.006):
    x0, x1, y0, y1 = 3.54, 5.00, 5.13, 6.545
    v, f, uv = lattice(x0, y0, x1, y1, z, NX, NY, wave)
    return mesh(scene, 'Quilt', v, f, uv)


def _fill(obj):
    """Down is never even: the filling lies in clouds."""
    g = obj.vertex_groups.new(name='fill')
    n, w, d = NX + 1, 1.47, 1.415
    for i in range(len(obj.data.vertices)):
        x, y = i % n / NX * w, i // n / NY * d
        edge = min(x, w - x, y, d - y)
        cloud = .62 + .38 * math.sin(x * 11 + 2 * math.sin(y * 7)) * math.sin(y * 9.5 + 1.4 * math.sin(x * 6))
        g.add([i], max(.10, min(1, edge / .055)) ** .6 * (.45 + .55 * cloud), 'REPLACE')
    return 'fill'


def over(scene):
    """The quilt over someone who lies on his back."""
    bed(scene, True, .016)
    obj = _quilt(scene, TOP + .36)
    solver(obj, mass=.55, tension=15, bend=1.0, self_=KEEP, quality=8, shrink=-.012)
    run(scene, 80)
    freeze(scene, obj, 9)
    t = thick(obj, .024, 1); t.vertex_group = _fill(obj); t.thickness_vertex_group = .25
    return obj


def off(scene):
    """The same quilt, taken by its near corner and thrown towards the feet and the wall."""
    bed(scene, False, .018)
    obj = _quilt(scene, TOP + .05)
    n = NX + 1
    held = [i for i in range(len(obj.data.vertices)) if i % n < 7 and i // n < 46]
    pins = group(obj, 'pin', [(i, 1.0) for i in held])
    obj.shape_key_add(name='Basis')
    start = {i: obj.data.vertices[i].co.copy() for i in held}
    keys, frames = [], (1, 14, 26, 38, 50)
    # up off the chest, over, and down on what lies there already
    path = [(0, 0, 0), (.16, .10, .34), (.62, .38, .46), (.98, .62, .30), (1.00, .62, .060)]
    for k, (dx, dy, dz) in enumerate(path[1:]):
        key = obj.shape_key_add(name='K%d' % k, from_mix=False)
        for i in held:
            row = (i // n) / 46
            p = start[i]
            gather = .30                                # the hand draws the hem together
            key.data[i].co = (p.x + dx - .10 * row, p.y + dy + (.45 - row) * .84 * gather * min(1, (k + 1) / 2), p.z + dz + .035 * math.sin(row * 9))
        keys.append(key)
    for k, key in enumerate(keys):
        for j, f in enumerate(frames):
            key.value = 1.0 if j == k + 1 else 0.0
            key.keyframe_insert('value', frame=f)
    m = solver(obj, mass=.5, tension=15, bend=.9, pin=pins, self_=KEEP, quality=9)
    m.settings.pin_stiffness = 1.0
    m.settings.keyframe_insert('pin_stiffness', frame=52)
    m.settings.pin_stiffness = 0.0
    m.settings.keyframe_insert('pin_stiffness', frame=54)
    run(scene, 135)
    freeze(scene, obj, 9)
    # Its outer side lies on its outer side where it is folded: the filling goes the other way.
    t = thick(obj, .015, 1, -1.0); t.vertex_group = _fill(obj); t.thickness_vertex_group = .3
    return obj


def throw(scene):
    """A wool throw left over the end of the low cupboards."""
    a, b, c, d = BENCH
    wall(scene, (a, b, 0), (c, d, BENCH_TOP + .055)); wall(scene, (a - 1, b - .5, -.1), (c + 1, d + 1.5, 0)); wall(scene, (a - 1, b - .3, 0), (c + 1, b, 2.4))
    v, f, uv = lattice(7.16, 2.735, 7.72, 3.60, BENCH_TOP + .085, 56, 86, .0)
    q = [(7.42 + (x - 7.42) * .80 + .05 * math.sin((y - 2.8) * 2.2), y, z + .016 * math.sin((x - 7.16) * 62 + 2 * math.sin(y * 5))) for x, y, z in v]
    obj = mesh(scene, 'Throw', q, f, uv)
    # its upper end leans on the wall and stays there
    solver(obj, mass=.35, tension=13, bend=.30, self_=.0032, quality=8, pin=group(obj, 'pin', [(i, 1.0) for i in range(57)]))
    run(scene, 70)
    freeze(scene, obj)
    thick(obj, .0045, 1)
    return obj


def rug(scene):
    """Lies flat but for what feet have pushed into it and one lifted corner."""
    x0, y0, x1, y1 = RUG
    wall(scene, (x0 - 1, y0 - 1, -.1), (x1 + 1, y1 + 1, 0), 60, .001)
    v, f, uv = lattice(x0, y0, x1, y1, .010, 122, 85, .0)
    q = []
    for x, y, z in v:
        a, b = (x - x0) / (x1 - x0), (y - y0) / (y1 - y0)
        ridge = .020 * math.exp(-((a * 1.0 + b * .28 - .82) / .022) ** 2) * math.exp(-((b - .22) / .22) ** 2)
        curl = .030 * max(0, 1 - math.hypot(a / .055, (1 - b) / .075)) ** 1.5
        q.append((x, y, z + ridge + curl))
    obj = mesh(scene, 'Rug', q, f, uv)
    solver(obj, mass=1.6, tension=40, bend=9, self_=0, quality=8, shrink=-.0012)
    run(scene, 40)
    freeze(scene, obj)
    thick(obj, .0085, 1)
    return obj


def _cushion(scene, w, d, h, pressure, dent=()):
    """Six panels sewn along their edges, filled, sat on."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = (v.co.x * w, v.co.y * d, v.co.z * h)
    for _ in range(5):
        long_ = [e for e in bm.edges if e.calc_length() > .024]
        if not long_:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_, cuts=1, use_grid_fill=True)
    me = bpy.data.meshes.new('Cushion'); bm.to_mesh(me); bm.free()
    layer = me.uv_layers.new(name='Sheet')
    for p in me.polygons:
        n = [abs(c) for c in p.normal]
        ax = n.index(max(n))
        for li in p.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            layer.data[li].uv = (co.y, co.z) if ax == 0 else (co.x, co.z) if ax == 1 else (co.x, co.y)
        p.use_smooth = True
    for _ in range(4):
        me.materials.append(None)
    obj = bpy.data.objects.new('Cushion', me); scene.collection.objects.link(obj)
    obj.location = (0, 0, h / 2 + .002)
    wall(scene, (-w, -d, -.1), (w, d, 0), 60, .001)
    seams = [(v.index, 1.0) for v in me.vertices if v.co.z < -h * .499]
    for k, (x, y, r) in enumerate(dent):
        b = bounce(ball(scene, (x, y, h + .24), (r, r * .8, .11)), 20)
        b.location.z = h + .24; b.keyframe_insert('location', frame=20)
        b.location.z = h + .082; b.keyframe_insert('location', frame=38)
    solver(obj, mass=.012, tension=70, bend=.3, pressure=pressure * 2.6, pin=group(obj, 'pin', seams), self_=0, quality=9, shrink=-.012)
    run(scene, 52)
    return freeze(scene, obj)


def cushion(scene):
    return _cushion(scene, .905, .40, .052, 1.5, ((-.12, .01, .20),))


def seat(scene):
    return _cushion(scene, .905, .50, .085, 1.7, ((.10, .0, .21),))


HANGER = [(-.205, .082, -.160), (-.105, .082, -.108), (0, .082, -.078), (.105, .082, -.108), (.205, .082, -.160)]


NU, NV, MU, MV = 92, 72, 30, 60


def coat(scene):
    """A work jacket on a hanger. Authored flat against the wall:
    x across it, y out from the wall (0 at the wall), z up; the peg is at the origin."""
    nu, nv = NU, NV                                     # round the body, from collar to hem
    verts, uv, faces, mark, pins = [], [], [], [], []
    long, half, deep = .68, .270, .058

    def body(s, t):
        """s: 0..1 round from the opening in front, t: 0 at the collar .. 1 at the hem."""
        a = 2 * math.pi * (s * .955 + .0225)
        wide = half * (.30 + .70 * min(1, (t / .16)) ** .55) * (1 + .03 * t)
        d = deep * (.62 + .38 * min(1, t / .2))
        return (-wide * math.sin(a), .025 + d + d * math.cos(a), -.062 - long * t - .070 * min(1, t / .16) * abs(math.sin(a)) ** 1.3 * (1 - t))
    for j in range(nv + 1):
        for i in range(nu + 1):
            verts.append(body(i / nu, j / nv)); uv.append((i / nu * 1.12, j / nv * long))
    for j in range(nv):
        for i in range(nu):
            faces.append((j * (nu + 1) + i, (j + 1) * (nu + 1) + i, (j + 1) * (nu + 1) + i + 1, j * (nu + 1) + i + 1))
            mark.append(1 if i < 2 or i >= nu - 2 or j >= nv - 4 else 0)
    # sleeves: tubes from the shoulders that hang beside the body
    mu, mv, r = MU, MV, .068
    for side in (1, -1):
        base = len(verts)
        for j in range(mv + 1):
            t = j / mv
            cx, cz = side * (.222 + .070 * min(1, t * 3.2) - .02 * t), -.168 - .58 * t
            rr = r * (1.12 - .34 * t)
            for i in range(mu):
                a = 2 * math.pi * i / mu
                verts.append((cx + rr * math.cos(a) * (1 + .15 * (1 - t)), .082 + rr * .80 * math.sin(a), cz + (.055 * (1 - t) ** 3) * -side * math.cos(a))); uv.append((i / mu * .42 + 2 * (side > 0), t * .60))
        for j in range(mv):
            for i in range(mu):
                q = (base + (j + 1) * mu + i, base + (j + 1) * mu + (i + 1) % mu, base + j * mu + (i + 1) % mu, base + j * mu + i)
                faces.append(q); mark.append(1 if j >= mv - 5 else 0)
        for i in range(mu):
            pins.append((base + i, .0))
        # the armhole: springs of no length that draw the sleeve onto the body
        coat.seams = getattr(coat, 'seams', [])
    # collar: a standing band on the first ring
    base, rows = len(verts), 7
    for j in range(1, rows + 1):
        for i in range(nu + 1):
            x, y, z = verts[i]
            verts.append((x * (1 + .012 * j), .082 + (y - .082) * (1 + .015 * j), z + .008 * j)); uv.append((i / nu * .5 + 3, j * .008))
    for j in range(rows):
        for i in range(nu):
            a0 = i if j == 0 else base + (j - 1) * (nu + 1) + i
            b0 = base + j * (nu + 1) + i
            faces.append((a0, a0 + 1, b0 + 1, b0)); mark.append(1)
    obj = mesh(scene, 'Coat', verts, faces, uv, mark)
    mid = nu // 2
    # what the hanger carries: the ring of the neck, the line of the shoulders, the crown of each sleeve
    pin = [(i, 1.0) for i in range(nu + 1)]
    for j in range(1, 15):
        for i in range(nu + 1):
            across = abs(math.sin(2 * math.pi * (i / nu * .955 + .0225)))
            if across > .86:
                pin.append((j * (nu + 1) + i, 1.0))
    for s in range(2):
        first = (nu + 1) * (nv + 1) + s * mu * (mv + 1)
        pin += [(first + j * mu + i, 1.0 if j < 2 else .5) for j in range(3) for i in range(mu)]
    pin += [(base + (j - 1) * (nu + 1) + i, 1.0) for j in range(1, rows + 1) for i in range(nu + 1)]
    # sewn armholes: loose edges between the first ring of a sleeve and the nearest cloth of the body
    me = obj.data
    co = np.array([v.co[:] for v in me.vertices])
    bodies = (nu + 1) * (nv + 1)
    sew = []
    for s in range(2):
        first = bodies + s * mu * (mv + 1)
        for i in range(mu):
            d = np.linalg.norm(co[:bodies] - co[first + i], axis=1)
            d[co[:bodies, 2] < -.35] = 9
            sew.append((first + i, int(np.argmin(d))))
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
    for a, b in sew:
        if bm.edges.get((bm.verts[a], bm.verts[b])) is None:
            bm.edges.new((bm.verts[a], bm.verts[b]))
    bm.to_mesh(me); bm.free()
    wall(scene, (-1, -.2, -2), (1, 0, 1), 18)
    for (ax, ay, az), (bx, by, bz) in zip(HANGER, HANGER[1:]):
        d = math.hypot(bx - ax, bz - az)
        bounce(ball(scene, ((ax + bx) / 2, ay, (az + bz) / 2), (d * .62, .016, .012), (0, -math.atan2(bz - az, bx - ax), 0)), 30)
    m = solver(obj, mass=.38, tension=20, bend=1.1, pin=group(obj, 'pin', pin), self_=.0030, quality=9)
    m.settings.use_sewing_springs, m.settings.sewing_force_max = True, 3.0
    run(scene, 105)
    freeze(scene, obj)
    # the threads are not drawn
    bm = bmesh.new(); bm.from_mesh(obj.data)
    bmesh.ops.delete(bm, geom=[e for e in bm.edges if not e.link_faces], context='EDGES')
    bm.to_mesh(obj.data); bm.free()
    thick(obj, .0035, 0, -1.0).material_offset = 2
    return obj


def bag(scene):
    """A canvas bag with little in it, hung by its strap: same frame as the coat, origin at the hook."""
    w, d, h = .34, .13, .36
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = (v.co.x * w, .085 + v.co.y * d, -.48 + v.co.z * h)
    for _ in range(5):
        long_ = [e for e in bm.edges if e.calc_length() > .016]
        if not long_:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_, cuts=1, use_grid_fill=True)
    me = bpy.data.meshes.new('Bag'); bm.to_mesh(me); bm.free()
    layer = me.uv_layers.new(name='Sheet')
    for p in me.polygons:
        n = [abs(c) for c in p.normal]
        ax = n.index(max(n))
        for li in p.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            layer.data[li].uv = (co.y, co.z) if ax == 0 else (co.x, co.z) if ax == 1 else (co.x, co.y)
        p.use_smooth = True
    for _ in range(4):
        me.materials.append(None)
    obj = bpy.data.objects.new('Bag', me); scene.collection.objects.link(obj)
    wall(scene, (-1, -.2, -2), (1, 0, 1), 15)
    top = -.48 + h / 2
    pin = [(v.index, 1.0) for v in me.vertices if v.co.z > top - .004 and abs(abs(v.co.x) - w * .44) < .016 and abs(v.co.y - .085) < .03]
    solver(obj, mass=.05, tension=30, bend=.5, pressure=1.1, pin=group(obj, 'pin', pin), self_=.0040, quality=9, shrink=-.02)
    run(scene, 80)
    return freeze(scene, obj)


if __name__ == '__main__':
    import time
    bpy.ops.wm.read_factory_settings(use_empty=True)
    wanted = sys.argv[sys.argv.index('--') + 1:] or ['sheet', 'pillow', 'over', 'off', 'throw', 'rug', 'cushion', 'seat', 'coat', 'bag']
    for name in wanted:
        if name.startswith('--'):
            continue
        t = time.monotonic()
        (STORE / (name + '.npz')).unlink(missing_ok=True)
        p, f, uv, mark = get(name)
        print('HAB', name, len(p), 'points', len(f), 'faces', '%.0fs' % (time.monotonic() - t), 'x %.2f..%.2f y %.2f..%.2f z %.2f..%.2f' % (p[:, 0].min(), p[:, 0].max(), p[:, 1].min(), p[:, 1].max(), p[:, 2].min(), p[:, 2].max()), flush=True)
