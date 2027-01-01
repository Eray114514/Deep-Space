"""Everything soft, by Blender's cloth solver: sheet, pillow, two quilts, throw, bag,
rug. Each piece starts flat or as it was sewn and falls, is lain on, is pulled off: its
folds come from what happened to it. Cushions are not solved (pad), so that the throw
can lie on the very shape that is drawn; the coat is cut in coat.py.

Results are kept in test-results/habitat1/cloth; `--cloth` or a missing file solves again.
All coordinates here are Blender's own, x = u, y = w, z = up.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.append(str(HERE))

from habplan import *

STORE = HERE.parents[3] / 'test-results' / 'habitat1' / 'cloth'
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
    if name == 'off':
        p = _clear(p, faces)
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


def _solve(name):
    main = bpy.context.window.scene if bpy.context.window else bpy.context.scene
    scene = bpy.data.scenes.new('Cloth')
    if bpy.context.window:
        bpy.context.window.scene = scene
    scene.render.fps = 25
    scene.gravity = (0, 0, -9.81)
    with bpy.context.temp_override(scene=scene, view_layer=scene.view_layers[0]):
        obj = {'sheet': sheet, 'pillow': pillow, 'off': off, 'bag': bag, 'rug': rug, 'throw': throw}[name](scene)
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
    solver(obj, mass=.14, tension=9, bend=.02, pin=group(obj, 'pin', pins), shrink=-.024, self_=0, quality=8)
    # somebody has lain here and turned over: shoulder, back and hip press it down and drag it along
    for (x, y), (a, b), (dx, dy) in (((3.88, 5.88), (.40, .15), (.045, .070)),):
        part = bounce(ball(scene, (x, y, TOP + .30), (a, b, .10), (0, 0, .10), 40), 80, .002)
        for fr in range(1, 92):
            down, along, up = (min(1, max(0, (fr - s) / n)) for s, n in ((18, 14), (34, 26), (64, 12)))
            part.location = (x + dx * along, y + dy * along, TOP + .30 - .197 * down + .25 * up)
            part.keyframe_insert('location', frame=fr)
    run(scene, 88)
    freeze(scene, obj)
    # the edge of the mattress has given way where he sits down to put his boots on
    for v in obj.data.vertices:
        v.co.z -= .015 * math.exp(-((v.co.x - 3.92) / .20) ** 2 - ((v.co.y - w0 - .03) / .14) ** 2) * min(1, max(0, (v.co.z - TOP + .12) / .10))
    return obj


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


HEAD = (3.260, 5.950)                       # where it lay on the pillow


def pillow(scene):
    bed(scene)
    obj = bagged(scene, 'Pillow', (.42, .66), (54, 84), 0)
    obj.location = (3.255, 5.965, TOP + .10)
    head = bounce(ball(scene, (*HEAD, TOP + .60), (.135, .108, .135)), 8)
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


QUILT = (3.775, 4.975, 5.50, 6.50, 1.42)   # the part of the bed it covers before it is pushed away, and how long it is
ASIDE = dict(w=(6.13, 6.52), u=(3.75, 5.00), high=.28)      # where it may be afterwards: the rest is for who gets up


def _fill(obj):
    """Down is never even: the filling lies in clouds."""
    g = obj.vertex_groups.new(name='fill')
    n, w, d = NX + 1, QUILT[1] - QUILT[0], QUILT[4]
    for i in range(len(obj.data.vertices)):
        x, y = i % n / NX * w, i // n / NY * d
        edge = min(x, w - x, y, d - y)
        cloud = .62 + .38 * math.sin(x * 11 + 2 * math.sin(y * 7)) * math.sin(y * 9.5 + 1.4 * math.sin(x * 6))
        g.add([i], max(.10, min(1, edge / .055)) ** .6 * (.45 + .55 * cloud), 'REPLACE')
    return 'fill'


def _shove(scene, name, out, high, turn=1):
    """An uneven board as broad as the bed, such as arms and knees make of themselves. It leans back as it goes up."""
    us, zs = np.linspace(3.60, 5.10, 46), np.linspace(-.03, high, 12)
    v = [(u, out + .016 * math.sin(u * 7.3 + 1) + .011 * math.sin(u * 17 + z * 9) - .38 * max(0, z - .05) ** 1.3, TOP + z) for z in zs for u in us]
    n = len(us)
    f = [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i)[::turn] for j in range(len(zs) - 1) for i in range(n - 1)]
    return bounce(mesh(scene, name, v, f), 4, .008)


def off(scene):
    """The quilt, pushed away to the window before he opened his eyes: it was over the bed, now it lies in a heap along the wall."""
    bed(scene, False, .010)
    wall(scene, (3.0, ASIDE['w'][1] - .012, 0), (5.2, 6.8, 2), 12)
    wall(scene, (3.0, 5.0, TOP - .1), (ASIDE['u'][0] + .010, 6.6, 1.6), 4)
    wall(scene, (ASIDE['u'][1] - .010, 5.0, TOP - .1), (5.3, 6.6, 1.6), 4)
    x0, x1, y0, y1, long = QUILT
    _, f, uv = lattice(x0, 0, x1, long, 0, NX, NY, 0)
    # it has been slept under: it begins in the waves its length needs to find room between the edge of the bed and the wall
    ts = np.linspace(0, 1, 2000)
    line = lambda high: np.stack([y0 + (y1 - y0) * ts, high * (.5 - .5 * np.cos(2 * math.pi * 3 * ts))], 1)
    far = lambda high: np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line(high), axis=0), axis=1))])
    low, high = 0.0, .5
    for _ in range(30):
        mid = (low + high) / 2
        low, high = (mid, high) if far(mid)[-1] < long else (low, mid)
    run_, at = far(high), line(high)
    v = []
    for s_, t_ in uv:
        y, z = np.interp(t_, run_, at[:, 0]), np.interp(t_, run_, at[:, 1])
        v.append((x0 + s_, y, TOP + .030 + z * (.86 + .14 * math.sin(s_ * 6 + 1)) + .010 * (1 + math.sin(s_ * 11 + 2 * math.sin(t_ * 6)))))
    obj = mesh(scene, 'Quilt', v, f, uv)
    arm = _shove(scene, 'Arm', 5.44, .50, -1)                 # cloth only feels the side a face looks to
    lid = wall(scene, (3.5, 5.0, TOP + .60), (5.2, 6.6, TOP + .66), 2)      # a hand that pats it down
    ease = lambda t: t * t * (3 - 2 * t)
    far, near = ASIDE['w'][0] + .060 - 5.44, ASIDE['w'][0] + .034 - 5.44
    for fr in range(1, 131):
        push = ease(min(1, max(0, (fr - 8) / 62)))
        arm.location.y = far * push + (near - far) * ease(min(1, max(0, (fr - 84) / 14)))
        arm.keyframe_insert('location', frame=fr)
        press = ease(min(1, max(0, (fr - 58) / 20))) - .55 * ease(min(1, max(0, (fr - 86) / 14)))
        lid.location.z = -.345 * press
        lid.keyframe_insert('location', frame=fr)
    m = solver(obj, mass=.35, tension=18, bend=7.0, self_=KEEP, quality=10, damp=7)
    m.collision_settings.collision_quality, m.collision_settings.friction = 5, 5
    run(scene, 128)
    freeze(scene, obj, 14)
    t = thick(obj, .034, 1, 0); t.vertex_group = _fill(obj); t.thickness_vertex_group = .3
    return obj


# ---- cushions: a seam below, a side that swells, a seam above, a full crown

CUSHION = dict(w=.910, d=.392, h=.050, crown=.026, dents=((-.16, .02, .17, .010), (.14, -.03, .13, .004)))
SEAT = dict(w=.905, d=.500, h=.080, crown=.030, dents=((.12, .0, .19, .011),))
CUSHION_W = BENCH[1] + .209                # middle of the cushions' depth


def cushion_places():
    a, _, b, _ = BENCH
    return [(a + (b - a) * (i + .5) / 3, CUSHION_W, 1 if i != 1 else -1) for i in range(3)]


def _round(w, d, r, n):
    """A rounded rectangle about the origin, counter clockwise seen from above, with close points at its corners."""
    out = []
    for cx, cy, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * i / 6)), cy + r * math.sin(math.radians(a0 + 90 * i / 6))) for i in range(7)]
    full = []
    for p, q in zip(out, out[1:] + out[:1]):
        m = max(1, round(math.hypot(q[0] - p[0], q[1] - p[1]) / n))
        full += [(p[0] + (q[0] - p[0]) * i / m, p[1] + (q[1] - p[1]) * i / m) for i in range(m)]
    return np.array(full)


def pad(w, d, h, crown, dents=(), seed=0.0):
    """-> points (x, y, z up), faces, sheet coordinates, and the line of the upper seam."""
    edge = _round(w, d, .030, .020)
    n = len(edge)
    long = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(np.append(edge, edge[:1], 0), axis=0), axis=1))])
    normal = np.roll(edge, -1, 0) - np.roll(edge, 1, 0)
    normal = np.stack([normal[:, 1], -normal[:, 0]], 1) / np.linalg.norm(normal, axis=1)[:, None]
    rows, uv = [], []

    def ring(at, z, run):
        rows.append(np.column_stack([at, np.broadcast_to(z, n)])); uv.append(run)
    for out, z in ((-.040, .0006), (-.012, .0008), (-.0035, .0030), (-.0005, .0075)):
        ring(edge + normal * out, z, [(long[i], z + out) for i in range(n)])
    for t in np.linspace(0, 1, 8)[1:-1]:                      # the side, drawn in a little where it has been sat on
        pull = .0011 * np.sin(long[:n] * 47 + seed) * math.sin(math.pi * t) + .0006 * np.sin(long[:n] * 113 + seed * 3)
        ring(edge + normal * (.0052 * math.sin(math.pi * t) ** .8 + pull)[:, None], .0075 + (h - .0075) * t, [(long[i], h * t) for i in range(n)])
    seam = len(rows); ring(edge - normal * .0008, h, [(long[i], h) for i in range(n)])

    def top(x, y):
        a, b = np.abs(2 * x / w), np.abs(2 * y / d)
        z = h + crown * (1 - a ** 7) ** .55 * (1 - b ** 4) ** .55
        for cx, cy, r, deep in dents:
            q = np.hypot(x - cx, (y - cy) * 1.25) / r
            z = z - deep * np.exp(-q ** 2 * 1.4) + deep * .35 * np.exp(-((q - 1.35) / .42) ** 2)
        # cloth that is a little too large for its filling
        rim = np.exp(-(1 - np.maximum(a, b)) * 9)
        return z + .0011 * np.sin(x * 61 + 2.3 * np.sin(y * 23 + seed)) * rim * np.sqrt(np.clip(1 - np.maximum(a, b) ** 6, 0, 1)) + .0007 * np.sin(x * 17 + y * 29 + seed)
    for s in (.992, .978, .958, .93, .895, .85, .79, .71, .62, .52, .41, .30, .19, .09):
        at = edge * (1 - (1 - s) * np.array([1.0, 1.0]))
        ring(at, top(at[:, 0], at[:, 1]), [(x + .5, y + .5) for x, y in at])
    pts = np.concatenate([*rows, [[0, 0, float(top(np.float64(0), np.float64(0)))]]])
    faces, sheet = [], []
    for j in range(len(rows) - 1):
        u, v = uv[j], uv[j + 1]
        if j == seam:
            u = [(x + .5, y + .5) for x, y in edge]
        for i in range(n):
            q = (i + 1) % n
            faces.append((j * n + i, j * n + q, (j + 1) * n + q, (j + 1) * n + i))
            sheet += [u[i], (long[i + 1], u[q][1]) if j < seam else u[q], (long[i + 1], v[q][1]) if j < seam else v[q], v[i]]
    j, c = len(rows) - 1, len(pts) - 1
    for i in range(n):
        q = (i + 1) % n
        faces.append((j * n + i, j * n + q, c)); sheet += [uv[j][i], uv[j][q], (.5, .5)]
    return pts, faces, np.array(sheet), rows[seam]


def under_throw(scene=None):
    """What the throw lies on, as it is drawn: cushions, the top of the cupboards, their front."""
    a, b, c, d = BENCH
    p, f, _, _ = pad(**CUSHION)
    out = [(np.array([(s * x + u, s * y + w, z + BENCH_TOP) for x, y, z in p]), f) for u, w, s in cushion_places()]
    for lo, hi in (((a - .006, b, .430), (c + .006, d + .008, BENCH_TOP)), ((a, b, 0), (c, d, .433)), ((a - 1, b - .2, 0), (c + .5, b, 1.2)), ((a - 1, b, -.1), (c + 1, d + 1, 0))):
        x, y, z = zip(lo, hi)
        v = np.array([(x[i & 1], y[(i >> 1) & 1], z[(i >> 2) & 1]) for i in range(8)], float)
        out.append((v, [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]))
    return out


THROW = dict(at=7.46, wide=.60, back=BENCH[1] + .050, long=.765, n=(74, 76), thick=.0050, gap=.0035)


def _hill(t, lean):
    """One fold seen from its end: round on top, easy on one side and steeper on the other, flat at its foot."""
    t = t + lean * (1 - np.clip(np.abs(t), 0, 1) ** 2)
    return np.where(np.abs(t) < 1, (.5 + .5 * np.cos(math.pi * np.clip(t, -1, 1))) ** .9, 0)


# where a fold runs (share of the breadth at the wall, over the edge, at the hem), half its breadth, its height at the same three, its lean
FOLDS = [((.07, .10, .05), .085, (.010, .016, .020), .20), ((.27, .25, .21), .120, (.022, .030, .044), -.30), ((.41, .47, .43), .085, (.000, .014, .030), .25),
         ((.58, .63, .66), .125, (.030, .027, .046), .32), ((.80, .78, .86), .090, (.008, .019, .032), -.25), ((.95, .96, .99), .070, (.016, .010, .016), .1)]


def throw(scene):
    """A wool throw somebody has pulled over the end of the seat. Not solved but laid: it follows what is
    really under it, and the cloth that goes into its folds is missing from its breadth."""
    from mathutils import Vector
    solids, (nx, ny), long, wide, w0 = under_throw(), THROW['n'], THROW['long'], THROW['wide'], THROW['back']
    grown = trees(solids)
    cushions = [t for t in grown if not isinstance(t, tuple)]
    lip, lip_z = BENCH[3] + .008, BENCH_TOP
    ws = np.linspace(w0, BENCH[3] + .004, 90)
    v, s = np.linspace(0, long, ny + 1), np.linspace(0, 1, nx + 1)

    def under(x):
        """The line a cloth takes over everything at x: no hollows in it. -> points and normals along `v`."""
        pts = [(w0 - .05, BENCH_TOP + CUSHION['h'] + CUSHION['crown'] * .6)]
        for w in ws:
            hits = [h[0].z for h in (t.ray_cast(Vector((x, w, 1.2)), Vector((0, 0, -1))) for t in cushions) if h[0] is not None]
            if hits:
                pts.append((w, max(hits)))
        pts += [(lip, lip_z), (lip, 0.0)]
        hull = []
        for q in pts:
            while len(hull) > 1 and (hull[-1][0] - hull[-2][0]) * (q[1] - hull[-2][1]) - (hull[-1][1] - hull[-2][1]) * (q[0] - hull[-2][0]) >= 0:
                hull.pop()
            hull.append(q)
        hull = np.array(hull)
        run_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(hull, axis=0), axis=1))])
        start = np.interp(w0, hull[:, 0], run_)
        fine = np.arange(0, long + .12, .002)
        line = np.stack([np.interp(start + fine, run_, hull[:, i]) for i in (0, 1)], 1)
        # wool does not turn on an edge: ease the line, always to the outside
        for _ in range(3):
            pad_ = np.concatenate([np.repeat(line[:1], 12, 0), line, line[-1:] + (line[-1:] - line[-2:-1]) * np.arange(1, 13)[:, None]])
            kern = np.hanning(25); kern /= kern.sum()
            line = np.stack([np.convolve(pad_[:, i], kern, 'valid') for i in (0, 1)], 1)
        way = np.gradient(line, axis=0); way /= np.linalg.norm(way, axis=1)[:, None]
        return [np.stack([np.interp(v, fine, c) for c in q.T], 1) for q in (line, np.stack([-way[:, 1], way[:, 0]], 1))]

    edge = .36                                                # about here it goes over the front
    keys = np.array([0, edge, long])
    smooth_ = lambda q: np.interp(v, np.linspace(0, long, 200), np.convolve(np.pad(np.interp(np.linspace(0, long, 200), keys, q), 30, 'edge'), np.hanning(61) / np.hanning(61).sum(), 'valid'))
    V, S = np.meshgrid(v, s, indexing='ij')
    hang = np.clip((V - edge) / .12, 0, 1)
    d = np.zeros_like(V)
    for i, (run_, half, tall, lean) in enumerate(FOLDS):
        c = smooth_(run_) + .010 * np.sin(v * 8 + i * 2.1)
        w = half * (1 + .18 * np.sin(v * 5 + i * 1.7))
        d = np.maximum(d, 0) + smooth_(tall)[:, None] * _hill((S - c[:, None]) / w[:, None], lean)
    # slack: long low waves across it where it lies, and the pull from the edge down into the folds
    d += .0026 * (1 + np.sin(S * 23 + 2.2 * np.sin(V * 11))) * (1 - .5 * hang) + .0016 * (1 + np.sin(V * 46 + S * 17 + 2 * np.sin(S * 9))) * (1 - hang)
    d += .012 * hang ** 2 * (V - edge) / (long - edge) + THROW['gap']
    d += .006 * np.exp(-V / .02) * (1 + np.sin(S * 11 + 1))   # the far end is not pressed down
    # the same cloth everywhere: what goes up in a fold is missing in its breadth
    step = np.maximum(wide / nx, 1e-6)
    rise = np.diff(d, axis=1)
    dx = np.sqrt(np.maximum(step ** 2 - rise ** 2, (.30 * step) ** 2))
    x = np.concatenate([np.zeros((ny + 1, 1)), np.cumsum(dx, axis=1)], 1)
    kern = np.hanning(15) / np.hanning(15).sum()
    x = np.stack([np.convolve(np.pad(c, 7, 'edge'), kern, 'valid') for c in x.T], 1)
    x = x - x[:, [nx // 2]] + THROW['at'] + (.035 * np.sin((v - .1) * 3.2) - .030 * (v / long) ** 2)[:, None]
    lines = {}
    def line(u):
        key = round(u / .004)
        if key not in lines:
            lines[key] = under(key * .004)
        return lines[key]
    q = np.zeros((ny + 1, nx + 1, 3))
    for j in range(ny + 1):
        for i in range(nx + 1):
            at, out = line(x[j, i])
            # the hem is not a ruler: folds draw it up
            m = min(j, ny)
            q[j, i] = (x[j, i], at[m, 0] + out[m, 0] * d[j, i], at[m, 1] + out[m, 1] * d[j, i] + .25 * d[j, i] * max(0, (v[j] - .6) / .2))
    for _ in range(3):                                        # the steps between two looks at the cushions
        q[:, 1:-1] = q[:, 1:-1] * .5 + (q[:, :-2] + q[:, 2:]) * .25
    f = [(j * (nx + 1) + i, j * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i) for j in range(ny) for i in range(nx)]
    q = q.reshape(-1, 3)
    f = [tuple(reversed(c)) for c in f] if _down(q, f[0]) else f
    obj = mesh(scene, 'Throw', q, f, [(a * wide, b) for b in v for a in s])
    _lift(scene, obj, solids, THROW['gap'] * .7)
    thick(obj, THROW['thick'], 1)
    return obj


def _down(q, f):
    a, b, c = (np.array(q[i]) for i in f[:3])
    return np.cross(b - a, c - b)[2] < 0


def trees(solids):
    """Shapes to measure from: a box as its two corners, anything else as a tree of its faces."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    return [(Vector(np.min(p, axis=0)), Vector(np.max(p, axis=0))) if len(f) == 6 else BVHTree.FromPolygons([Vector(v) for v in np.asarray(p).tolist()], f) for p, f in solids]


def _to_box(at, lo, hi):
    from mathutils import Vector
    out = Vector([max(lo[i] - at[i], 0) - max(at[i] - hi[i], 0) for i in range(3)])
    if out.length > 1e-9:
        return out.length, -out.normalized()
    depth, i, s = min((min(at[i] - lo[i], hi[i] - at[i]), i, -1 if at[i] - lo[i] < hi[i] - at[i] else 1) for i in range(3))
    return -depth, Vector([s if j == i else 0 for j in range(3)])


def clearance(at, grown):
    """Signed distance to the nearest of some closed shapes, and the way out of it."""
    best, way = 9.0, None
    for tree in grown:
        if isinstance(tree, tuple):
            d, normal = _to_box(at, *tree)
            if d < best:
                best, way = d, normal
            continue
        hit, normal, _, d = tree.find_nearest(at, .2)
        if hit is None:
            continue
        side = (at - hit).dot(normal)
        d = d if side >= 0 else -d
        if d < best:
            best, way = d, normal
    return best, way


def _lift(scene, obj, solids, gap):
    """Nothing of the cloth may be nearer than `gap` to what it lies on: push out what is, and let its neighbours follow."""
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(scene.view_layers[0].depsgraph)) if obj.modifiers else obj.data
    obj.modifiers.clear(); obj.data = me
    grown = trees(solids)
    near = [[] for _ in me.vertices]
    for e in me.edges:
        a, b = e.vertices; near[a].append(b); near[b].append(a)
    from mathutils import Vector
    for _ in range(14):
        push = {}
        for v in me.vertices:
            d, way = clearance(v.co, grown)
            if d < gap:
                push[v.index] = way * (gap - d + .0002)
        if not push:
            break
        for i, d in push.items():
            me.vertices[i].co += d
        soft = {n: [] for i in push for n in near[i] if n not in push}
        for n, l in soft.items():
            l += [push[i] for i in near[n] if i in push]
            me.vertices[n].co += sum(l, Vector()) / len(near[n]) * .8
    me.update()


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
    return freeze(scene, obj, 7)


if __name__ == '__main__':
    import time
    bpy.ops.wm.read_factory_settings(use_empty=True)
    wanted = sys.argv[sys.argv.index('--') + 1:] or ['sheet', 'pillow', 'off', 'throw', 'rug', 'bag']
    for name in wanted:
        if name.startswith('--'):
            continue
        t = time.monotonic()
        (STORE / (name + '.npz')).unlink(missing_ok=True)
        p, f, uv, mark = get(name)
        print('HAB', name, len(p), 'points', len(f), 'faces', '%.0fs' % (time.monotonic() - t), 'x %.2f..%.2f y %.2f..%.2f z %.2f..%.2f' % (p[:, 0].min(), p[:, 0].max(), p[:, 1].min(), p[:, 1].max(), p[:, 2].min(), p[:, 2].max()), flush=True)
