"""Vertex lighting for berth D04, baked with Cycles and written as one GLB.

Every vertex carries what the game shader needs to light it with no lamps at
run time (see src/station/zhenhai-hall.js):

  COLOR_0  rgb  sqrt(albedo), or the emission colour of a luminaire
           a    finish id * 16 + edge wear * 15
  _LIGHT   rgb  sqrt(B / RANGE): radiance a white diffuser would show under
                every steady lamp, direct and bounced, with the doors shut
           a    ambient occlusion (1 = open)
  _AUX     r    sqrt of the same quantity under the red door beacons alone
           g    sqrt(sky): share of the hemisphere that sees out of the open door
           b    sqrt(fill / FILL_RANGE): door light after its first bounce
           a    share of the door opening not hidden by anything in the hall;
                the shader gates the sun shaft with it

Large flat surfaces start coarse and are split where the baked light changes
quickly, so contact shadows get vertices and open floor does not.
"""
import json
import struct

import bmesh
import bpy
import numpy as np

import stage
from kit import FINISH
from plan import DOOR_W, DOOR_H

RANGE = 16.0
BEACON_RANGE = 4.0
FILL_RANGE = 0.25

NO_LIGHT = {'lamp', 'beacon', 'screen', 'glass', 'void'}
# longest edge before the first bake
COARSE = {'floor': 1.3, 'panel': 3.0, 'steel': 3.2, 'tread': 2.0, 'metal': 6.0, 'paint': 2.6, 'hazard': 2.0,
          'rubber': 6.0, 'tarp': 1.5, 'grate': 5.0}
# finish: (shortest edge, rounds, relative step that triggers a split, triangle ceiling)
ADAPT = {'floor': (0.26, 4, 0.2, 260000), 'paint': (0.35, 3, 0.25, 120000), 'panel': (0.6, 3, 0.26, 190000),
         'tread': (0.45, 2, 0.26, 80000), 'hazard': (0.45, 2, 0.26, 40000)}
DRAFT_ADAPT = {'floor': (0.6, 2, 0.25, 90000), 'panel': (1.0, 1, 0.3, 90000)}
LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def refine(obj, max_edge, passes=8):
    """Cut long edges while the faces are still quads, so a long member gains
    rings of vertices and not a fan of slivers; triangulate at the end."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for _ in range(passes):
        long_edges = [e for e in bm.edges if e.calc_length() > max_edge]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def _bake(obj, bake_type, pass_filter=None):
    me = obj.data
    ca = me.color_attributes
    if 'Bake' in ca:
        ca.remove(ca['Bake'])
    layer = ca.new('Bake', 'FLOAT_COLOR', 'CORNER')
    ca.active_color = layer
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    kw = dict(type=bake_type, target='VERTEX_COLORS')
    if pass_filter:
        kw['pass_filter'] = pass_filter
    bpy.ops.object.bake(**kw)
    data = np.zeros(len(me.loops) * 4, dtype=np.float32)
    ca['Bake'].data.foreach_get('color', data)
    ca.remove(ca['Bake'])
    data = np.nan_to_num(data.reshape(-1, 4), nan=0.0, posinf=0.0, neginf=0.0)
    return data


def _loops(me):
    vert = np.zeros(len(me.loops), dtype=np.int64)
    me.loops.foreach_get('vertex_index', vert)
    return vert


def _share(me, values):
    """One value per vertex and shading normal, so smooth surfaces weld."""
    vert = _loops(me)
    nrm = np.zeros(len(me.loops) * 3, dtype=np.float32)
    me.corner_normals.foreach_get('vector', nrm)
    q = np.round(nrm.reshape(-1, 3) * 24).astype(np.int64) + 32
    key = ((vert * 64 + q[:, 0]) * 64 + q[:, 1]) * 64 + q[:, 2]
    _, inverse = np.unique(key, return_inverse=True)
    count = np.bincount(inverse).astype(np.float32)
    out = np.empty_like(values)
    for c in range(values.shape[1]):
        out[:, c] = (np.bincount(inverse, weights=values[:, c]) / count)[inverse]
    return out


def _fair(me, corner, passes=1, weight=0.4):
    """Relax a per-corner value over the mesh edges; steps across hard edges
    stay, only each vertex's mean moves."""
    n = len(me.vertices)
    vert = _loops(me)
    edges = np.zeros(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get('vertices', edges)
    a, b = edges.reshape(-1, 2).T
    mean = np.bincount(vert, weights=corner, minlength=n) / np.maximum(1, np.bincount(vert, minlength=n))
    degree = np.maximum(1, np.bincount(a, minlength=n) + np.bincount(b, minlength=n))
    value = mean.copy()
    for _ in range(passes):
        around = (np.bincount(a, weights=value[b], minlength=n) + np.bincount(b, weights=value[a], minlength=n)) / degree
        value += (around - value) * weight
    return (corner + (value - mean)[vert]).astype(np.float32)


def _mend(me, e):
    """Lift single vertices that an attached part buries. They bake black and
    would smear a dark spike over every triangle around them."""
    n = len(me.vertices)
    vert = _loops(me)
    edges = np.zeros(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get('vertices', edges)
    a, b = edges.reshape(-1, 2).T
    count = np.maximum(1, np.bincount(vert, minlength=n))
    rgb = np.stack([np.bincount(vert, weights=e[:, c], minlength=n) / count for c in range(3)], axis=1)
    lum = rgb @ LUMA
    low = np.full(n, np.inf)
    np.minimum.at(low, a, lum[b])
    np.minimum.at(low, b, lum[a])
    degree = np.maximum(1, np.bincount(a, minlength=n) + np.bincount(b, minlength=n))
    around = np.stack([(np.bincount(a, weights=rgb[b, c], minlength=n) + np.bincount(b, weights=rgb[a, c], minlength=n))
                       / degree for c in range(3)], axis=1)
    buried = np.isfinite(low) & (lum < 0.45 * low)
    e[:, :3] = np.where(buried[vert][:, None], around[vert], e[:, :3])
    return int(buried.sum())


def adapt(obj, shortest, rounds, step, ceiling, note):
    """Split edges across which the lamp light changes by more than `step`."""
    for r in range(rounds):
        me = obj.data
        if len(me.polygons) > ceiling:
            break
        e = _bake(obj, 'DIFFUSE', {'DIRECT', 'INDIRECT'})
        vert = _loops(me)
        n = len(me.vertices)
        lum = np.bincount(vert, weights=e[:, :3] @ LUMA, minlength=n) / np.maximum(1, np.bincount(vert, minlength=n))
        floor_level = 0.3 * float(lum.mean()) + 1e-4
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.edges.ensure_lookup_table()
        picked = []
        for edge in bm.edges:
            a, b = lum[edge.verts[0].index], lum[edge.verts[1].index]
            if abs(a - b) > step * (max(a, b) + floor_level) and edge.calc_length() > shortest:
                picked.append(edge)
        if not picked:
            bm.free()
            break
        bmesh.ops.subdivide_edges(bm, edges=picked, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
        bm.to_mesh(me)
        bm.free()
        me.update()
        note('  adapt', obj.name, 'round', r + 1, 'split', len(picked), '->', len(me.polygons), 'triangles')


def wear(me, gain=2.4):
    """Convexity of narrow faces: where paint chips first. Only bevel strips
    score, so a wide panel never picks up a halo from its own corner."""
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.normal_update()
    value = np.zeros(len(bm.verts), dtype=np.float32)
    for v in bm.verts:
        if not v.link_edges:
            continue
        acc = 0.0
        for e in v.link_edges:
            d = e.other_vert(v).co - v.co
            length = d.length
            if length > 1e-9:
                acc += v.normal.dot(d) / length
        value[v.index] = max(0.0, min(1.0, -acc / len(v.link_edges) * gain))
    bm.free()
    vert = _loops(me)
    starts = np.empty(len(me.polygons), np.int32)
    counts = np.empty_like(starts)
    area = np.empty(len(starts), np.float32)
    me.polygons.foreach_get('loop_start', starts)
    me.polygons.foreach_get('loop_total', counts)
    me.polygons.foreach_get('area', area)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    corners = co.reshape(-1, 3)[vert]
    following = np.roll(np.arange(len(vert)), -1)
    following[starts + counts - 1] = starts
    longest = np.maximum.reduceat(np.linalg.norm(corners[following] - corners, axis=1), starts)
    breadth = 2 * area / np.maximum(longest, 1e-7)
    weight = np.minimum(1, 0.05 / np.maximum(breadth, 0.05)) ** 2
    return value[vert] * np.repeat(weight, counts)


def door_share(points, normals):
    """Form factor of the unobstructed door opening seen from each point, by
    quadrature over the opening. Used to turn the baked sky share into the
    fraction of the opening that is not hidden by anything in the hall."""
    xs = (np.arange(20) + 0.5) / 20 * 2 * DOOR_W - DOOR_W
    ys = (np.arange(8) + 0.5) / 8 * 2 * DOOR_H - DOOR_H
    gx, gy = np.meshgrid(xs, ys)
    samples = np.stack([gx.ravel(), gy.ravel(), np.full(gx.size, -1.0)], axis=1).astype(np.float32)
    area = (2 * DOOR_W / 20) * (2 * DOOR_H / 8)
    out = np.zeros(len(points), dtype=np.float32)
    for start in range(0, len(points), 200000):
        p = points[start:start + 200000]
        n = normals[start:start + 200000]
        acc = np.zeros(len(p), dtype=np.float32)
        for s in samples:
            d = s[None, :] - p
            r2 = np.maximum((d * d).sum(axis=1), 1.0)
            r = np.sqrt(r2)
            cos_p = np.maximum((d * n).sum(axis=1) / r, 0.0)
            cos_d = np.maximum(d[:, 2] / r, 0.0)
            acc += cos_p * cos_d / r2
        out[start:start + 200000] = acc * area / np.pi
    return out


def blackout(scene):
    """Light tight box round the reserved envelope with the door cut out, so
    the door sky passes cannot leak through a seam in the cladding."""
    x, y0, y1, z0, z1 = 112.0, -42.0, 54.0, -302.0, -0.56
    pts = [(-x, y0, z0), (x, y0, z0), (x, y1, z0), (-x, y1, z0), (-x, y0, z1), (x, y0, z1), (x, y1, z1), (-x, y1, z1),
           (-DOOR_W, -DOOR_H, z1), (DOOR_W, -DOOR_H, z1), (DOOR_W, DOOR_H, z1), (-DOOR_W, DOOR_H, z1)]
    faces = [(0, 1, 2, 3), (0, 4, 5, 1), (3, 2, 6, 7), (0, 3, 7, 4), (1, 5, 6, 2),
             (4, 8, 9, 5), (5, 9, 10, 6), (6, 10, 11, 7), (7, 11, 8, 4)]
    me = bpy.data.meshes.new('Blackout')
    me.from_pydata(stage.to_blender(np.array(pts)).tolist(), [], faces)
    mat = bpy.data.materials.new('Blackout')
    mat.use_nodes = True
    mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0, 0, 0, 1)
    me.materials.append(mat)
    obj = bpy.data.objects.new('Blackout', me)
    scene.collection.objects.link(obj)
    return obj


def white_world(scene, strength):
    world = scene.world
    tree = world.node_tree
    tree.nodes.clear()
    out = tree.nodes.new('ShaderNodeOutputWorld')
    bg = tree.nodes.new('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (1, 1, 1, 1)
    bg.inputs['Strength'].default_value = strength
    tree.links.new(bg.outputs[0], out.inputs['Surface'])


def run(scene, objects, lamps, kit, assets, out, draft, note):
    samples = 64 if draft else 256
    stage.setup_cycles(scene, 48 if draft else 96)
    stage.assign(objects, bake=True)
    stage.enable(lamps, 'main')
    white_world(scene, 0.0)
    shade = blackout(scene)
    lit = [o for o in objects if o['finish'] not in NO_LIGHT]
    doors = [o for o in objects if o['group'].startswith('Door')]

    for obj in objects:
        # the leaves are the view from the pad: give their plating inner vertices
        refine(obj, min(COARSE.get(obj['finish'], 1e9), 1.25 if obj['group'].startswith('Door') else 1e9))
    note('refined', sum(len(o.data.polygons) for o in objects), 'triangles')
    table = DRAFT_ADAPT if draft else ADAPT
    for obj in lit:
        if obj['finish'] in table and obj['group'] == 'Hall':
            shortest, rounds, step, ceiling = table[obj['finish']]
            adapt(obj, shortest, rounds, step, ceiling, note)
    note('adapted', sum(len(o.data.polygons) for o in objects), 'triangles')

    result = {}
    scene.cycles.samples = samples
    mended = 0
    for obj in lit:
        me = obj.data
        e = _share(me, _bake(obj, 'DIFFUSE', {'DIRECT', 'INDIRECT'}))
        mended += _mend(me, e)
        for c in range(3):
            e[:, c] = _fair(me, e[:, c], 2 if obj['finish'] in ('panel', 'floor') else 1)
        result[obj.name] = dict(light=np.clip(e[:, :3], 0, None))
    note('lamp light baked,', mended, 'buried vertices mended')

    stage.enable(lamps, 'beacon')
    scene.cycles.samples = 64
    for obj in lit:
        e = _share(obj.data, _bake(obj, 'DIFFUSE', {'DIRECT', 'INDIRECT'}))
        result[obj.name]['beacon'] = np.clip(e[:, :3].sum(axis=1) / 1.09, 0, None)
    note('beacon light baked')

    stage.enable(lamps)
    for o in doors:
        o.hide_render = True
    white_world(scene, 1.0)
    scene.cycles.samples = max(64, samples * 3 // 4)
    for obj in lit:
        if obj in doors:
            zero = np.zeros(len(obj.data.loops), dtype=np.float32)
            result[obj.name].update(sky=zero, fill=zero)
            continue
        me = obj.data
        sky = _share(me, _bake(obj, 'DIFFUSE', {'DIRECT'}))[:, :3].mean(axis=1)
        fill = _share(me, _bake(obj, 'DIFFUSE', {'INDIRECT'}))[:, :3] @ LUMA
        result[obj.name].update(sky=np.clip(sky, 0, 1), fill=np.clip(_fair(me, fill, 2, 0.5), 0, None))
    for o in doors:
        o.hide_render = False
    white_world(scene, 0.0)
    note('door light baked')

    scene.world.light_settings.distance = 1.6
    scene.cycles.samples = 64
    for obj in lit:
        me = obj.data
        ao = _share(me, _bake(obj, 'AO'))[:, 0]
        result[obj.name]['ao'] = np.clip(_fair(me, ao), 0, 1)
    note('occlusion baked')
    bpy.data.objects.remove(shade)

    write(objects, result, kit, assets, out, note)


SLABS = (-45.0, -90.0, -135.0, -180.0)


def write(objects, result, kit, assets, out, note):
    """Weld and write the raw GLB (pack.mjs compresses it)."""
    chunks = {}
    stats = []
    for obj in objects:
        me = obj.data
        fin = obj['finish']
        vert = _loops(me)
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
        colour = np.zeros((n, 4), np.uint8)
        light = np.zeros((n, 4), np.uint16)
        aux = np.zeros((n, 4), np.uint8)
        emitter = fin in ('lamp', 'beacon', 'screen')
        rgb = np.clip(base, 0, 1) if emitter else np.sqrt(np.clip(base, 0, 1))
        colour[:, :3] = np.round(rgb * 255)
        chipped = np.zeros(n, np.float32) if r is None else wear(me)
        colour[:, 3] = FINISH[fin] * 16 + np.round(np.clip(chipped, 0, 1) * 15).astype(np.uint8)
        light[:, 3] = 65535
        if r is not None:
            light[:, :3] = np.round(np.sqrt(np.clip(r['light'] / RANGE, 0, 1)) * 65535)
            light[:, 3] = np.round(r['ao'] * 65535)
            aux[:, 0] = np.round(np.sqrt(np.clip(r['beacon'] / BEACON_RANGE, 0, 1)) * 255)
            aux[:, 1] = np.round(np.sqrt(r['sky']) * 255)
            aux[:, 2] = np.round(np.sqrt(np.clip(r['fill'] / FILL_RANGE, 0, 1)) * 255)
            free = door_share(pos, nrm)
            seen = np.where(free > 1e-4, np.clip(r['sky'] / np.maximum(free, 1e-4), 0, 1), 1.0)
            if obj['group'].startswith('Door'):
                seen[:] = 1.0
            aux[:, 3] = np.round(seen * 255)
            lum = r['light'] @ LUMA
            stats.append((obj.name, len(me.polygons), float(lum.mean()), float(np.percentile(lum, 99.5)), float(lum.max()),
                          float(r['beacon'].max()), float(r['sky'].mean()), float(r['fill'].max())))
        # triangles are three consecutive loops after refine()
        tri = np.arange(n, dtype=np.int64).reshape(-1, 3)
        centre = pos.reshape(-1, 3, 3).mean(axis=1)
        if obj['group'] == 'Hall':
            slab = np.searchsorted(-np.array(SLABS), -centre[:, 2])
            names = ['Hall.%d' % s for s in slab] if fin != 'glass' else ['Glass'] * len(slab)
            keys = np.array(names)
        else:
            keys = np.array([obj['group']] * len(tri))
        for key in np.unique(keys):
            pick = tri[keys == key].ravel()
            chunks.setdefault(str(key), []).append((pos[pick], nrm[pick], colour[pick], light[pick], aux[pick]))
    for row in sorted(stats):
        note('  %-22s %8d tris  light mean %6.3f  p99.5 %6.2f  max %6.2f  beacon %5.2f  sky %5.3f  fill %5.3f' % row)

    blob = bytearray()
    views, accessors, meshes, nodes = [], [], [], []
    total = 0

    def view(data, target, stride=None):
        while len(blob) % 4:
            blob.append(0)
        v = dict(buffer=0, byteOffset=len(blob), byteLength=len(data), target=target)
        if stride:
            v['byteStride'] = stride
        blob.extend(data)
        views.append(v)
        return len(views) - 1

    def accessor(v, component, count, kind, normalized=False, lo=None, hi=None):
        a = dict(bufferView=v, componentType=component, count=count, type=kind)
        if normalized:
            a['normalized'] = True
        if lo is not None:
            a['min'], a['max'] = lo, hi
        accessors.append(a)
        return len(accessors) - 1

    for name in sorted(chunks):
        parts = chunks[name]
        pos, nrm, colour, light, aux = (np.concatenate([p[i] for p in parts]) for i in range(5))
        n8 = np.zeros((len(nrm), 4), np.int8)
        n8[:, :3] = np.round(np.clip(nrm, -1, 1) * 127)
        record = np.concatenate([np.round(pos * 10000).astype(np.int32).view(np.uint8).reshape(-1, 12), n8.view(np.uint8),
                                 colour, light.view(np.uint8).reshape(-1, 8), aux], axis=1)
        record = np.ascontiguousarray(record)
        keyed = record.view(np.dtype((np.void, record.shape[1]))).ravel()
        _, first, inverse = np.unique(keyed, return_index=True, return_inverse=True)
        index = inverse.astype(np.uint32)
        pos, n8, colour, light, aux = pos[first], n8[first], colour[first], light[first], aux[first]
        count = len(first)
        total += len(index) // 3
        attrs = dict(
            POSITION=accessor(view(pos.astype('<f4').tobytes(), 34962), 5126, count, 'VEC3',
                              lo=pos.min(axis=0).tolist(), hi=pos.max(axis=0).tolist()),
            NORMAL=accessor(view(n8.tobytes(), 34962, 4), 5120, count, 'VEC3', True),
            COLOR_0=accessor(view(colour.tobytes(), 34962), 5121, count, 'VEC4', True),
            _LIGHT=accessor(view(light.astype('<u2').tobytes(), 34962), 5123, count, 'VEC4', True),
            _AUX=accessor(view(aux.tobytes(), 34962), 5121, count, 'VEC4', True))
        indices = accessor(view(index.astype('<u4').tobytes(), 34963), 5125, len(index), 'SCALAR')
        meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=indices, mode=4)]))
        nodes.append(dict(name=name, mesh=len(meshes) - 1))
        note('  chunk %-10s %8d verts %8d tris' % (name, count, len(index) // 3))
    gltf = dict(asset=dict(version='2.0', generator='zhenhai/hangar/bake.py',
                           extras=dict(range=RANGE, beaconRange=BEACON_RANGE, fillRange=FILL_RANGE, finishes=FINISH)),
                extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'],
                scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes,
                accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    while len(blob) % 4:
        blob.append(0)
    raw = out / 'build'
    raw.mkdir(parents=True, exist_ok=True)
    path = raw / 'hangar.raw.glb'
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(blob)))
        f.write(struct.pack('<II', len(text), 0x4E4F534A))
        f.write(text)
        f.write(struct.pack('<II', len(blob), 0x004E4942))
        f.write(blob)
    note('wrote', path, '%.1f MiB' % (path.stat().st_size / 2 ** 20), total, 'triangles')
