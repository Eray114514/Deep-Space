"""Vertex light and reflection probes of a room of A01 (see workshop.py).

The splitting, sharing and mending of baked values is the Zhenhai yard's
(../../zhenhai/hangar/bake.py); this module decides what is baked and writes
the vertex stream that src/station/tianque-hall.js reads:

  COLOR_0  rgb  sqrt(albedo), or the emission colour of a luminaire
           a    finish id * 16 + edge wear * 15
  _LIGHT   rgb  sqrt(B / RANGE): radiance of a white diffuser under every lamp
           a    ambient occlusion (1 = open)
           displays keep their place in the screen atlas in rg, gain / 4 in b
"""
import json
import struct

import bmesh
import bpy
import numpy as np

import bake as yard
import probe as panorama
import stage
import stagecraft
from finish import FINISH

RANGE = 16.0
UNLIT = {'lamp', 'signal', 'screen', 'glass', 'void'}


def tones(me, seed):
    """One slight value step per plate: no two panels leave the line alike."""
    n = len(me.vertices)
    root = np.arange(n)
    edges = np.zeros(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get('vertices', edges)
    a, b = edges.reshape(-1, 2).T
    while True:
        low = np.minimum(root[a], root[b])
        before = root.copy()
        np.minimum.at(root, a, low)
        np.minimum.at(root, b, low)
        root = root[root]
        if (root == before).all():
            break
    rnd = np.random.default_rng(seed).random(n)
    return 1 + (rnd[root] - .5) * .075


def unsliver(bm, thin=2e-4):
    """Turn the long edge of every triangle without height. Cutting an edge of
    a leaning face leaves such triangles along it; their normal points anywhere,
    and what they bake smears over the good triangles at the same corners."""
    tint = bm.loops.layers.float_color.get('Base')
    turned = 0
    for _ in range(6):
        bm.faces.ensure_lookup_table()
        found = []
        for f in bm.faces:
            if len(f.verts) == 3:
                e = max(f.edges, key=lambda e: e.calc_length())
                if 2 * f.calc_area() < thin * e.calc_length():
                    found.append((f, e))
        busy, n = set(), 0
        for f, e in found:
            if not f.is_valid or not e.is_valid or len(e.link_faces) != 2:
                continue
            other = next(g for g in e.link_faces if g is not f)
            if f in busy or other in busy or len(other.verts) != 3:
                continue
            value = other.loops[0][tint].copy() if tint else None
            smooth, slot = other.smooth, other.material_index
            new = bmesh.utils.edge_rotate(e, False)
            if new is None:
                continue
            for g in new.link_faces:
                g.smooth, g.material_index = smooth, slot
                if tint:
                    for loop in g.loops:
                        loop[tint] = value
                g.normal_update()
                busy.add(g)
            n += 1
        turned += n
        if not n:
            break
    return turned


def tidy(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    n = unsliver(bm)
    if n:
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()
    return n


def split(obj, shortest, rounds, step, ceiling, note):
    """Split edges across which the lamp light changes by more than `step`.
    An edge that runs in under another part is worth far less: its dark end is
    never seen, and `uncover` lifts it. An edge that runs along a crease, with
    other light on either side of it than on itself, is cut as well."""
    for r in range(rounds):
        me = obj.data
        if len(me.polygons) > ceiling:
            break
        e = yard._bake(obj, 'DIFFUSE', {'DIRECT', 'INDIRECT'})
        vert, n = yard._loops(me), len(me.vertices)
        lum = np.bincount(vert, weights=e[:, :3] @ yard.LUMA, minlength=n) / np.maximum(1, np.bincount(vert, minlength=n))
        mean = float(lum.mean())
        level, dark = .3 * mean + 1e-4, .004 * mean
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.edges.ensure_lookup_table()
        picked = []
        for edge in bm.edges:
            a, b = lum[edge.verts[0].index], lum[edge.verts[1].index]
            if abs(a - b) > step * (max(a, b) + level) and edge.calc_length() > shortest * (3 if min(a, b) < dark else 1):
                picked.append(edge)
            elif edge.calc_length() > 2 * shortest and len(edge.link_faces) == 2 and min(a, b) > dark:
                far = [lum[v.index] for f in edge.link_faces for v in f.verts if v not in edge.verts]
                if len(far) == 2 and min(far) > dark and abs(a + b - sum(far)) / 2 > .5 * step * (max(a, b) + level):
                    picked.append(edge)
        if not picked:
            bm.free()
            break
        bmesh.ops.subdivide_edges(bm, edges=picked, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
        unsliver(bm)
        bm.to_mesh(me)
        bm.free()
        me.update()
        note('  adapt', obj.name, 'round', r + 1, 'split', len(picked), '->', len(me.polygons), 'triangles')


def uncover(me, light, ao):
    """Corners that lie under another part bake black, and the triangle that
    reaches out from under it would carry the black with it. They take the
    light of the open corners next to them on the same surface instead."""
    vert = yard._loops(me)
    nrm = np.zeros(len(me.loops) * 3, dtype=np.float32)
    me.corner_normals.foreach_get('vector', nrm)
    q = np.round(nrm.reshape(-1, 3) * 24).astype(np.int64) + 32
    _, group = np.unique(((vert * 64 + q[:, 0]) * 64 + q[:, 1]) * 64 + q[:, 2], return_inverse=True)
    n = int(group.max()) + 1
    count = np.bincount(group, minlength=n)
    value = np.stack([np.bincount(group, weights=v, minlength=n) / count for v in (*light.T, ao)], axis=1)
    covered = value[:, 3] < .045
    starts = np.empty(len(me.polygons), np.int64)
    counts = np.empty_like(starts)
    me.polygons.foreach_get('loop_start', starts)
    me.polygons.foreach_get('loop_total', counts)
    after = np.arange(len(vert)) + 1
    after[starts + counts - 1] = starts
    a, b = np.concatenate([group, group[after]]), np.concatenate([group[after], group])
    known, lifted = ~covered, 0
    for _ in range(40):
        use = known[b] & ~known[a]
        if not use.any():
            break
        near = np.bincount(a[use], minlength=n)
        found = near > 0
        for c in range(4):
            value[found, c] = np.bincount(a[use], weights=value[b[use], c], minlength=n)[found] / near[found] * (.8 if c == 3 else 1)
        known |= found
        lifted += int(found.sum())
    out = value[group]
    under = covered[group]
    return np.where(under[:, None], out[:, :3], light), np.where(under, out[:, 3], ao), lifted


def run(scene, objects, lamps, kit, room, out, draft, baking, note):
    room.surroundings(scene)
    if baking:
        _bake(scene, objects, lamps, room, out, draft, note)
    probes(scene, objects, lamps, room, out, draft, note)


def _bake(scene, objects, lamps, room, out, draft, note):
    stage.setup_cycles(scene, 32 if draft else 320)
    stage.assign(objects, bake=True)
    stage.enable(lamps, 'main')
    yard.white_world(scene, 0.0)
    lit = [o for o in objects if o['finish'] not in UNLIT]
    for obj in objects:
        table = {**room.coarse, **room.coarse_in.get(obj['group'], {})}
        yard.refine(obj, table.get(obj['finish'], 1e9) * (room.draft if draft else 1))
    turned = sum(tidy(o) for o in lit)
    note('refined', sum(len(o.data.polygons) for o in objects), 'triangles,', turned, 'slivers turned')
    if not draft:
        for obj in lit:
            table = room.adapt_in.get(obj['group'], room.adapt)
            if obj['finish'] in table:
                split(obj, *table[obj['finish']], note)
    result = {}
    scene.world.light_settings.distance = room.occlusion
    scene.cycles.samples = 64
    for obj in lit:
        result[obj.name] = dict(ao=yard._share(obj.data, yard._bake(obj, 'AO'))[:, 0])
    note('occlusion baked')
    scene.cycles.samples = 64 if draft else 512
    lifted = 0
    for obj in lit:
        me, r = obj.data, result[obj.name]
        e = yard._share(me, yard._bake(obj, 'DIFFUSE', {'DIRECT', 'INDIRECT'}))
        light, ao, n = uncover(me, e[:, :3], r['ao'])
        lifted += n + yard._mend(me, light)
        for c in range(3):
            light[:, c] = yard._fair(me, light[:, c], 1)
        r['light'], r['ao'] = np.clip(light, 0, None), np.clip(yard._fair(me, ao), 0, 1)
    note('lamp light baked,', lifted, 'covered corners lifted')
    write(objects, result, room, out, note)


def write(objects, result, room, out, note):
    chunks, stats = {}, []
    for number, obj in enumerate(objects):
        me, fin = obj.data, obj['finish']
        vert = yard._loops(me)
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', co)
        pos = stage.to_game(co.reshape(-1, 3)[vert]).astype(np.float32)
        nrm = np.empty(len(me.loops) * 3, np.float32)
        me.corner_normals.foreach_get('vector', nrm)
        nrm = stage.to_game(nrm.reshape(-1, 3))
        base = np.empty(len(me.loops) * 4, np.float32)
        me.color_attributes['Base'].data.foreach_get('color', base)
        base = base.reshape(-1, 4)[:, :3]
        n = len(vert)
        r = result.get(obj.name)
        colour, light = np.zeros((n, 4), np.uint8), np.zeros((n, 4), np.uint16)
        light[:, 3] = 65535
        edge = np.zeros(n, np.float32)
        if fin == 'screen':
            light[:, :3] = np.round(np.clip(base * (1, 1, .25), 0, 1) * 65535)
        elif fin in UNLIT:
            colour[:, :3] = np.round(np.clip(base, 0, 1) * 255)
        else:
            if fin in ('shell', 'graphite', 'deck'):
                base = base * tones(me, number)[vert][:, None]
            colour[:, :3] = np.round(np.sqrt(np.clip(base, 0, 1)) * 255)
            edge = np.clip(yard.wear(me), 0, 1)
            light[:, :3] = np.round(np.sqrt(np.clip(r['light'] / RANGE, 0, 1)) * 65535)
            light[:, 3] = np.round(r['ao'] * 65535)
            lum = r['light'] @ yard.LUMA
            stats.append((obj.name, len(me.polygons), float(lum.mean()), float(np.percentile(lum, 99.5)), float(lum.max())))
        colour[:, 3] = FINISH[fin] * 16 + np.round(edge * 15).astype(np.uint8)
        name = room.chunk(obj['group'], fin)
        chunks.setdefault(name, []).append((pos, nrm, colour, light))
    for row in sorted(stats):
        note('  %-20s %8d tris  light mean %6.3f  p99.5 %6.2f  max %6.2f' % row)
    save(chunks, out / 'build' / (room.name + '.raw.glb'), note)


def save(chunks, path, note):
    blob, views, accessors, meshes, nodes = bytearray(), [], [], [], []
    total = 0

    def view(data, target, stride=None):
        while len(blob) % 4:
            blob.append(0)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data), target=target, **({'byteStride': stride} if stride else {})))
        blob.extend(data)
        return len(views) - 1

    def accessor(data, component, kind, normalized=False, target=34962, stride=None, **extra):
        accessors.append(dict(bufferView=view(data.tobytes(), target, stride), componentType=component, count=len(data), type=kind,
                              **({'normalized': True} if normalized else {}), **extra))
        return len(accessors) - 1

    for name in sorted(chunks):
        pos, nrm, colour, light = (np.ascontiguousarray(np.concatenate([p[i] for p in chunks[name]])) for i in range(4))
        n8 = np.zeros((len(nrm), 4), np.int8)
        n8[:, :3] = np.round(np.clip(nrm, -1, 1) * 127)
        record = np.ascontiguousarray(np.concatenate([np.round(pos * 20000).astype(np.int32, order='C').view(np.uint8).reshape(-1, 12), n8.view(np.uint8), colour,
                                                      light.view(np.uint8).reshape(-1, 8)], axis=1))
        keyed = record.view(np.dtype((np.void, record.shape[1]))).ravel()
        _, first, inverse = np.unique(keyed, return_index=True, return_inverse=True)
        index = inverse.ravel().astype('<u4')
        pos, n8, colour, light = pos[first], n8[first], colour[first], light[first]
        total += len(index) // 3
        attrs = dict(POSITION=accessor(pos.astype('<f4'), 5126, 'VEC3', min=pos.min(axis=0).tolist(), max=pos.max(axis=0).tolist()),
                     NORMAL=accessor(n8, 5120, 'VEC3', True, stride=4), COLOR_0=accessor(colour, 5121, 'VEC4', True),
                     _LIGHT=accessor(light.astype('<u2'), 5123, 'VEC4', True))
        meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=accessor(index, 5125, 'SCALAR', target=34963), mode=4)]))
        nodes.append(dict(name=name, mesh=len(meshes) - 1))
        note('  chunk %-8s %8d verts %8d tris' % (name, len(first), len(index) // 3))
    gltf = dict(asset=dict(version='2.0', generator='tianque/interior/light.py'), extensionsUsed=['KHR_mesh_quantization'],
                extensionsRequired=['KHR_mesh_quantization'], scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes,
                accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    blob += b'\0' * (-len(blob) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(blob)))
        f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
        f.write(struct.pack('<II', len(blob), 0x004E4942) + blob)
    note('wrote', path, '%.1f MiB' % (path.stat().st_size / 2 ** 20), total, 'triangles')


def probes(scene, objects, lamps, room, out, draft, note):
    """One panorama per eye point, five roughness levels each, stacked in one
    Radiance file 512 pixels wide."""
    stage.setup_cycles(scene, 64 if draft else 384, denoise=True)
    stage.enable(lamps, 'main')
    stagecraft.PHYSICAL = room.white
    stage.assign(objects, bake=False)
    data = bpy.data.cameras.new('Probe')
    data.type = 'PANO'
    data.panorama_type = 'EQUIRECTANGULAR'
    data.clip_start, data.clip_end = .02, 400
    cam = bpy.data.objects.new('Probe', data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    width = 1024 if draft else 2048
    r = scene.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = width, width // 2, 100
    r.image_settings.file_format = 'HDR'
    scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.exposure = 'Standard', 'None', 0
    atlas = np.zeros((len(room.probes) * panorama.ATLAS, panorama.ATLAS, 3), np.float32)
    for number, (name, eye) in enumerate(room.probes):
        cam.location = stage.G(eye)
        cam.rotation_euler = stage.G((1, 0, 0)).to_track_quat('-Z', 'Y').to_euler()
        path = str(out / 'build' / ('probe-%s.hdr' % name))
        r.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path, check_existing=False)
        w, h = img.size
        px = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        pano = np.clip(np.nan_to_num(np.ascontiguousarray(px.reshape(h, w, 4)[::-1, ::-1, :3])), 0, panorama.CEILING)
        row, previous = number * panorama.ATLAS, None
        for i, (lw, lh, rough) in enumerate(panorama.LEVELS):
            level = panorama._shrink(np.minimum(pano, 60), lw, lh) if i == 0 else \
                panorama._blur(panorama._shrink(pano, 256, 128) if i == 1 else previous, lw, lh, rough)
            atlas[row:row + lh, :lw] = level
            row += lh
            previous = level
        note('probe', name, 'mean %.3f max %.1f' % (float(pano.mean()), float(pano.max())))
    bpy.data.objects.remove(cam)
    stagecraft.PHYSICAL = 0
    target = out / 'build' / (room.name + '-probe.hdr')
    panorama._write_hdr(target, atlas)
    note('wrote', target)
