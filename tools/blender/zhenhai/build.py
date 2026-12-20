"""Zhenhai orbital dockyard: geometry, baked visibility and flood lighting.

Run from the repository root with Blender 5.3:
  blender -b --python-exit-code 1 -P tools/blender/zhenhai/build.py
  node tools/blender/zhenhai/pack.mjs
Options after "--":
  --preview        skip the visibility and lamp bakes (fast framing passes)
  --shots a,b      render the named review cameras to test-results/zhenhai/preview
  --only A,B       preview a subset without writing the production streams
  --berth          rebake just D04 against the rest of the yard
"""
import bpy
import sys
import json
import math
import time
from pathlib import Path
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).parent))
import yard

root = Path(__file__).resolve().parents[3]
out = root / 'assets-src' / 'zhenhai' / 'build'
out.mkdir(parents=True, exist_ok=True)
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
preview = '--preview' in args
berth = '--berth' in args


def option(name):
    return args[args.index(name) + 1].split(',') if name in args else None


only = option('--only')
shots = option('--shots')
started = time.monotonic()


def log(*a):
    print(*a, round(time.monotonic() - started, 1), 's', flush=True)


def unit(a):
    return a / np.maximum(1e-12, np.linalg.norm(a, axis=1, keepdims=True))


def hashed(rows):
    """64-bit row hashes for welding large integer tables."""
    h = np.zeros(len(rows), np.uint64)
    for i in range(rows.shape[1]):
        h = (h ^ rows[:, i].astype(np.int64).astype(np.uint64)) * np.uint64(0x9E3779B97F4A7C15)
        h ^= h >> np.uint64(29)
    return h


def tessellate(soup):
    """Flatten a soup to per-corner streams and a triangle list."""
    pos, fnorm, coat, smooth, chart, tris = [], [], [], [], [], []
    base = 0
    for k, (V, C, S, U) in sorted(soup.groups.items()):
        v = np.concatenate(V)
        c = np.concatenate(C)
        sm = np.concatenate(S)
        uv = np.concatenate(U)
        n = np.cross(v, np.roll(v, -1, axis=1)).sum(axis=1)
        area = np.linalg.norm(n, axis=1)
        keep = area > 1e-5
        v, c, sm, uv, n = v[keep], c[keep], sm[keep], uv[keep], n[keep] / area[keep, None]
        m = len(v)
        pos.append(v.reshape(-1, 3))
        fnorm.append(np.repeat(n, k, axis=0))
        coat.append(np.repeat(c, k, axis=0))
        smooth.append(np.repeat(sm, k))
        chart.append(uv.reshape(-1, 2))
        idx = np.arange(m * k).reshape(m, k) + base
        for i in range(1, k - 1):
            tris.append(np.stack([idx[:, 0], idx[:, i], idx[:, i + 1]], axis=1))
        base += m * k
    pos = np.concatenate(pos)
    fnorm = np.concatenate(fnorm)
    coat = np.concatenate(coat).astype('f')
    smooth = np.concatenate(smooth)
    chart = np.concatenate(chart)
    tris = np.concatenate(tris)
    normal = fnorm.copy()
    if smooth.any():
        # Average only among curved faces. Flat end caps keep a crisp rim.
        ids = np.nonzero(smooth)[0]
        key = hashed(np.round(pos[ids] * 200).astype(np.int64))
        _, inv = np.unique(key, return_inverse=True)
        acc = np.zeros((inv.max() + 1, 3))
        np.add.at(acc, inv, fnorm[ids])
        normal[ids] = unit(acc)[inv]
    # Sheet coordinates in metres: one projection per polygon.
    ref = np.where((np.abs(fnorm[:, 1]) > .87)[:, None], np.array([[0., 0., 1.]]), np.array([[0., 1., 0.]]))
    axis = unit(np.cross(ref, fnorm))
    other = np.cross(fnorm, axis)
    uv = np.stack([(pos * axis).sum(1), (pos * other).sum(1)], axis=1)
    explicit = ~np.isnan(chart[:, 0])
    uv[explicit] = chart[explicit]
    return dict(pos=pos, normal=normal, coat=coat, uv=uv, axis=axis, tris=tris)


def to_blender(p):
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], axis=1)


def make_object(name, pos, tris, layers=None):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(pos))
    me.vertices.foreach_set('co', to_blender(pos).astype('f').ravel())
    me.loops.add(len(tris) * 3)
    me.loops.foreach_set('vertex_index', tris.astype('i').ravel())
    me.polygons.add(len(tris))
    me.polygons.foreach_set('loop_start', np.arange(len(tris), dtype='i') * 3)
    me.update(calc_edges=True)
    for key, values in (layers or {}).items():
        layer = me.attributes.new(key, 'FLOAT_COLOR', 'POINT')
        layer.data.foreach_set('color', np.ascontiguousarray(values, 'f').ravel())
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


RAYS = 10
SPIRAL = [(math.cos(i * 2.39996323) * math.sqrt((i + .42) / RAYS), math.sin(i * 2.39996323) * math.sqrt((i + .42) / RAYS),
           math.sqrt(1 - (i + .42) / RAYS)) for i in range(RAYS)]


def visibility(tree, pos, normal, reach=560., eps=.45):
    """Hemispherical sky visibility at unique corners, in station space."""
    key = hashed(np.concatenate([np.round(pos * 50), np.round(normal * 200)], axis=1).astype(np.int64))
    _, first, inv = np.unique(key, return_index=True, return_inverse=True)
    P = to_blender(pos[first])
    N = to_blender(normal[first])
    result = np.ones(len(first), 'f')
    Z = Vector((0, 0, 1))
    X = Vector((1, 0, 0))
    cast = tree.ray_cast
    for k in range(len(first)):
        n = Vector(N[k])
        u = n.cross(Z if abs(n.z) < .9 else X).normalized()
        v = n.cross(u)
        origin = Vector(P[k]) + eps * n
        acc = 0.
        for x, y, z in SPIRAL:
            d = cast(origin, u * x + v * y + n * z, reach)[3]
            if d is not None:
                acc += 1 - d / reach
        result[k] = max(.16, 1 - acc * .94 / RAYS)
    return result[inv]


def floodlight(tree, pos, normal, lamps, cell=256.):
    """Irradiance from the fixed sodium and white floods, per corner."""
    light = np.zeros((len(pos), 2), 'f')
    if not len(lamps):
        return light
    key = hashed(np.concatenate([np.round(pos * 50), np.round(normal * 200)], axis=1).astype(np.int64))
    _, first, inv = np.unique(key, return_index=True, return_inverse=True)
    P = pos[first]
    N = normal[first]
    E = np.zeros((len(first), 2), 'f')
    grid = np.floor(P / cell).astype(np.int64)
    gk = grid[:, 0] + grid[:, 1] * 4096 + grid[:, 2] * 4096 * 4096
    order = np.argsort(gk, kind='stable')
    gk = gk[order]
    cast = tree.ray_cast
    for lamp in lamps:
        lp = lamp[:3]
        ld = lamp[3:6]
        kind, power, reach = int(lamp[6]), lamp[7], lamp[8]
        lo = np.floor((lp - reach) / cell).astype(np.int64)
        hi = np.floor((lp + reach) / cell).astype(np.int64)
        picks = []
        for iy in range(lo[1], hi[1] + 1):
            for iz in range(lo[2], hi[2] + 1):
                a = np.searchsorted(gk, lo[0] + iy * 4096 + iz * 4096 * 4096)
                b = np.searchsorted(gk, hi[0] + iy * 4096 + iz * 4096 * 4096, side='right')
                if b > a:
                    picks.append(order[a:b])
        if not picks:
            continue
        ids = np.concatenate(picks)
        L = lp - P[ids]
        d = np.linalg.norm(L, axis=1)
        ok = (d < reach) & (d > .05)
        ids, L, d = ids[ok], L[ok], d[ok]
        L /= d[:, None]
        cosn = (N[ids] * L).sum(1)
        cone = -(L @ ld)
        r0 = reach / 5.5
        e = power * np.clip(cosn, 0, 1) * np.clip((cone + .18) / .62, 0, 1) ** 1.5 / (1 + (d / r0) ** 2)
        e *= np.clip(1.15 - d / reach, 0, 1)
        ok = e > .004
        ids, L, d, e = ids[ok], L[ok], d[ok], e[ok]
        if not preview:
            origin = to_blender(P[ids] + N[ids] * .5)
            direction = to_blender(L)
            for j in range(len(ids)):
                if cast(Vector(origin[j]), Vector(direction[j]), d[j] - 1.2)[0] is not None:
                    e[j] = 0
        np.add.at(E[:, kind], ids, e)
    return E[inv]


def bake_apron(tree, origin, lamps):
    """Regular texels instead of interpolating across a 40 m steel plate.
    Rows run out from the threshold. Sample just above flush markings."""
    w, h = 1024, 512
    result = np.empty((h, w, 3), 'f')
    for row in range(0, h, 32):
        x, z = np.meshgrid((np.arange(w) + .5) * (420 / w) - 210, (np.arange(row, row+32) + .5) * (210 / h))
        p = origin + np.column_stack([x.ravel(), np.full(x.size, -15.62), z.ravel()])
        n = np.broadcast_to(np.array([0., 1., 0.]), p.shape)
        local = visibility(tree, p, n, reach=14., eps=.05)
        pools = floodlight(tree, p, n, lamps)
        result[row:row+32] = np.column_stack([local, np.sqrt(np.clip(pools * .5, 0, 1))]).reshape(32, w, 3)
    # Suppress the small steps between hemispherical visibility samples
    # without blurring the cast shadows of cranes, rails and cable drums.
    a = result[:, :, 0]
    for axis in (0, 1):
        padded = np.pad(a, 1, mode='edge')
        a[:] = .5*a + .25*(np.roll(padded, 1, axis) + np.roll(padded, -1, axis))[1:-1, 1:-1]
    np.rint(result * 255).astype('u1').tofile(out / 'apron.rgb')
    log('baked apron')


def export(name, data, ao, light):
    coat = data['coat'].copy()
    rgb = np.sqrt(np.clip(coat[:, :3], 0, 1))
    # The fourth light byte selects the berth finish and the planar bake.
    detail = np.zeros(len(ao))
    if name in ('Gate', 'DoorUpper', 'DoorLower'):
        detail.fill(.5)
        if name == 'Gate':
            top = (data['normal'][:, 1] > .98) & (data['pos'][:, 1] < -15.56)
            detail[top] = 1.
    stream = np.column_stack([
        data['pos'], data['normal'], data['uv'], data['axis'],
        rgb, coat[:, 3:4],
        ao, np.sqrt(np.clip(light * .5, 0, 1)), detail,
    ]).astype('<f4')
    # Weld identical corners. Curved members share most of theirs.
    q = np.concatenate([np.round(stream[:, :3] * 500), np.round(stream[:, 3:6] * 127),
                        np.round(stream[:, 6:8] * 64), np.round(stream[:, 8:11] * 127),
                        np.round(stream[:, 11:14] * 255), np.round(stream[:, 14:15] * 1024),
                        np.round(stream[:, 15:19] * 255)], axis=1).astype(np.int64)
    _, first, inv = np.unique(hashed(q), return_index=True, return_inverse=True)
    stream = stream[first]
    tris = inv[data['tris']]
    assert np.isfinite(stream).all(), name
    stream.tofile(out / (name + '.vtx'))
    tris.astype('<u4').tofile(out / (name + '.idx'))
    return [len(stream), len(tris)]


def review(objects, cameras):
    """Cycles frames for judging mass, rhythm and night lighting."""
    scene = bpy.context.scene
    fast = '--eevee' in args
    scene.render.engine = 'CYCLES'
    if fast:
        for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
            try:
                scene.render.engine = engine
                break
            except Exception:
                pass
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'OPTIX'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type in ('OPTIX', 'CUDA')
        scene.cycles.device = 'GPU'
    except Exception as error:
        print('CPU render', error)
    scene.cycles.samples = 40
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 2
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    try:
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception as error:
        print('view transform', error)
    world = bpy.data.worlds.new('Orbit')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (.035, .05, .085, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = .55
    scene.world = world
    mat = bpy.data.materials.new('Review')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    col = nt.nodes.new('ShaderNodeAttribute')
    col.attribute_name = 'Col'
    emit = nt.nodes.new('ShaderNodeAttribute')
    emit.attribute_name = 'Emit'
    nt.links.new(col.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(emit.outputs['Color'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 1.
    bsdf.inputs['Roughness'].default_value = .52
    bsdf.inputs['Metallic'].default_value = .35
    for obj in objects:
        obj.data.materials.append(mat)
    sun = bpy.data.lights.new('Sun', 'SUN')
    sun.energy = 6.
    sun.angle = .009
    lamp = bpy.data.objects.new('Sun', sun)
    scene.collection.objects.link(lamp)
    cam_data = bpy.data.cameras.new('Review')
    cam_data.clip_start = 5 if not fast else 200
    cam_data.clip_end = 400000 if not fast else 600000
    cam = bpy.data.objects.new('Review', cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    target = root / 'test-results' / 'zhenhai' / 'preview'
    target.mkdir(parents=True, exist_ok=True)
    for name in shots:
        eye, aim, lens, sun_dir, night = cameras[name]
        e = Vector(to_blender(np.array([eye], 'd'))[0])
        a = Vector(to_blender(np.array([aim], 'd'))[0])
        cam.location = e
        cam.rotation_euler = (a - e).to_track_quat('-Z', 'Y').to_euler()
        cam_data.lens = lens
        d = Vector(to_blender(np.array([sun_dir], 'd'))[0]).normalized()
        lamp.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
        sun.energy = .0 if night else 6.
        world.node_tree.nodes['Background'].inputs[1].default_value = .06 if night else .55
        scene.render.filepath = str(target / (name + '.png'))
        bpy.ops.render.render(write_still=True)
        log('shot', name)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path = out / 'manifest.json'
    manifest = json.loads(path.read_text()) if berth else {}
    data = {}
    pos, tris, lamps, sprites = [], [], [], []
    base = total = 0
    def placed(rows, width, soup):
        rows = np.array(rows, 'd').reshape(-1, width)
        rows[:, :3] += np.asarray(getattr(soup, 'origin', (0., 0., 0.)), 'd')
        return rows
    # Keep one occluder and one light list for the entire station, even
    # when only the door and landing shelf need new corner streams.
    for name, soup in yard.assemblies(only):
        lamps.append(placed(soup.lamps, 9, soup))
        sprites.append(placed(soup.sprites, 11, soup))
        d = tessellate(soup)
        d['origin'] = np.asarray(getattr(soup, 'origin', (0., 0., 0.)), 'd')
        d['world'] = d['pos'] + d['origin']
        total += len(d['tris'])
        log(name, len(d['tris']), 'triangles')
        key = hashed(np.round(d['world'] * 100).astype(np.int64))
        _, first, inv = np.unique(key, return_index=True, return_inverse=True)
        pos.append(d['world'][first])
        # Stencils float clear of the plating and must not shade it.
        solid = d['coat'][d['tris'][:, 0], 3] < 3.5
        tris.append(inv[d['tris'][solid]] + base)
        base += len(first)
        if not berth or getattr(soup, 'local', False):
            data[name] = d
    log('total', total)
    pos, tris = np.concatenate(pos), np.concatenate(tris)
    lamps, sprites = np.concatenate(lamps), np.concatenate(sprites)
    occluder = make_object('Occluder', pos, tris)
    tree = None
    if not preview or len(lamps):
        dg = bpy.context.evaluated_depsgraph_get()
        tree = BVHTree.FromObject(occluder, dg)
        log('bvh')
    objects = []
    for name, d in data.items():
        ao = np.ones(len(d['pos']), 'f') if preview else visibility(tree, d['world'], d['normal'])
        light = floodlight(tree, d['world'], d['normal'], lamps)
        if not only and not preview:
            manifest[name] = export(name, d, ao, light)
            log('baked', name, manifest[name])
        if shots:
            kind = d['coat'][:, 3]
            rgb = d['coat'][:, :3] * ao[:, None] ** 1.4
            glow = (light[:, :1] * np.array([[1., .55, .2]]) + light[:, 1:] * np.array([[.75, .88, 1.]])) * d['coat'][:, :3] * 2.2
            rng = np.random.default_rng(5)
            lit = np.repeat(rng.random(len(kind) // 3 + 1), 3)[:len(kind)]
            window = (kind > .5) & (kind < 1.5)
            glow[window] = d['coat'][window, :3] * (.4 + 1.6 * (lit[window] > .45))[:, None]
            rgb[window] = .02
            lum = kind < -.5
            glow[lum] = d['coat'][lum, :3] * 6.
            rad = (kind > 1.5) & (kind < 3.)
            rgb[rad] = d['coat'][rad, :3]
            layers = {'Col': np.column_stack([rgb, np.ones(len(rgb))]), 'Emit': np.column_stack([glow, np.ones(len(rgb))])}
            # Corner streams become plain vertices for the review mesh.
            objects.append(make_object(name, d['world'], d['tris'], layers))
    # A partial build is for review frames only: its lights are incomplete.
    if not only and not preview:
        if 'Gate' in data:
            bake_apron(tree, data['Gate']['origin'], lamps)
        path.write_text(json.dumps(manifest, indent=1))
        sprites.astype('<f4').tofile(out / 'sprites.bin')
        lamps.astype('<f4').tofile(out / 'lamps.bin')
    log('lamps', len(lamps), 'sprites', len(sprites))
    if shots:
        bpy.data.objects.remove(occluder)
        review(objects, yard.CAMERAS)


if __name__ == '__main__':
    main()
