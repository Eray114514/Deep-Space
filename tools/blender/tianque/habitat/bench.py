"""Blender side of the living ring: meshes, lamps, vertex light by group, probes,
packages. The helpers that mend baked values are the stations' own
(../../zhenhai/hangar/bake.py, ../interior/light.py).

Streams of a vertex in the package:
  POSITION  int16, metres = node translation + node scale * value
  NORMAL    int8
  COLOR_0   sqrt(albedo), or the colour of a luminaire; alpha: occlusion
  _INFO     finish id, wear of the edge, tone of the piece, 0
  _SHEET    int16 / 8192: metres on the sheet the face was cut from; for a display its place on the page
  _LIGHT0.. one per light group: sqrt(luminance / range) as 16 bits in two bytes, then the
            share of red and of blue in the light
"""
import json
import math
import struct

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

import joinery                       # puts the shared folders on the path
import bake as yard
import light as rooms
import probe as panorama
from habplan import *
from surfaces import *

SHEET_STEP = 8192.0
LUMA = np.array([.2126, .7152, .0722], np.float32)
GAMES = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], np.float32)      # Blender to game


def B(p):
    return Vector((p[0], -p[2], p[1]))


def to_blender(a):
    a = np.asarray(a, np.float64)
    return a[:, [0, 2, 1]] * (1, -1, 1)


def to_game(a):
    return a[:, [0, 2, 1]] * np.array([1, 1, -1], a.dtype)


# ---------------------------------------------------------------- meshes

def build(kit, scene):
    objects = {}
    for name, b in sorted(kit.parts.items()):
        pts, loops, counts = np.concatenate(b.pts), np.concatenate(b.loops), np.concatenate(b.counts)
        cols, fins, uvs = np.concatenate(b.cols), np.concatenate(b.fins), np.concatenate(b.uvs)
        if name.startswith('Quilt'):
            weld = 0
        key = np.round(pts / 2e-5).astype(np.int64)
        _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
        verts, loops = pts[first], inverse.ravel()[loops]
        starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
        # corners that the weld has closed
        prev = np.arange(len(loops)) - 1
        prev[starts] = starts + counts - 1
        keep = loops != loops[prev]
        face = np.repeat(np.arange(len(counts)), counts)
        left = np.bincount(face[keep], minlength=len(counts))
        alive = left >= 3
        keep &= alive[face]
        loops, uvs, face = loops[keep], uvs[keep], face[keep]
        counts = left[alive]
        cols, fins = cols[alive], fins[alive]
        starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
        me = bpy.data.meshes.new(name)
        me.vertices.add(len(verts)); me.vertices.foreach_set('co', to_blender(verts).astype(np.float32).ravel())
        me.loops.add(len(loops)); me.loops.foreach_set('vertex_index', loops.astype(np.int32))
        me.polygons.add(len(counts)); me.polygons.foreach_set('loop_start', starts.astype(np.int32))
        me.polygons.foreach_set('loop_total', counts.astype(np.int32))
        layer = me.color_attributes.new('Base', 'FLOAT_COLOR', 'CORNER')
        layer.data.foreach_set('color', np.repeat(cols, counts, axis=0).astype(np.float32).ravel())
        me.uv_layers.new(name='Sheet').data.foreach_set('uv', uvs.astype(np.float32).ravel())
        me.attributes.new('Finish', 'INT', 'FACE').data.foreach_set('value', fins)
        me.polygons.foreach_set('use_smooth', np.ones(len(counts), bool))
        me.update(calc_edges=True)
        me.validate(verbose=False, clean_customdata=False)
        me.set_sharp_from_angle(angle=math.radians(46))
        soften(me)
        obj = bpy.data.objects.new(name, me)
        scene.collection.objects.link(obj)
        if not name.endswith('Glass'):
            mod = obj.modifiers.new('Weight', 'WEIGHTED_NORMAL')
            mod.mode, mod.weight, mod.keep_sharp = 'FACE_AREA_WITH_ANGLE', 80, True
            deps = bpy.context.evaluated_depsgraph_get()
            ev = obj.evaluated_get(deps).to_mesh()
            n = np.empty(len(ev.loops) * 3, np.float32)
            ev.corner_normals.foreach_get('vector', n)
            obj.evaluated_get(deps).to_mesh_clear()
            obj.modifiers.clear()
            me.attributes.new('Shade', 'FLOAT_VECTOR', 'CORNER').data.foreach_set('vector', n)
        objects[name] = obj
    return objects


def soften(me):
    """Bedclothes have no edges: a tight fold is still round."""
    soft = (finishes(me) == NAMES.index('linen')).tolist()
    if not any(soft):
        return
    bm = bmesh.new(); bm.from_mesh(me)
    for e in bm.edges:
        if len(e.link_faces) == 2 and all(soft[f.index] for f in e.link_faces) and e.calc_face_angle(0) < 2.3:
            e.smooth = True
    sharp = np.array([not e.smooth for e in bm.edges]); bm.free()
    kept = me.attributes.get('sharp_edge') or me.attributes.new('sharp_edge', 'BOOLEAN', 'EDGE')
    kept.data.foreach_set('value', sharp)
    me.update()


def finishes(me):
    fin = np.empty(len(me.polygons), np.int32)
    me.attributes['Finish'].data.foreach_get('value', fin)
    return fin


def corner_normals(me):
    n = np.empty(len(me.loops) * 3, np.float32)
    if 'Shade' in me.attributes:
        me.attributes['Shade'].data.foreach_get('vector', n)
    else:
        me.corner_normals.foreach_get('vector', n)
    n = n.reshape(-1, 3)
    return n / np.maximum(1e-6, np.linalg.norm(n, axis=1, keepdims=True))


def wear_normals(obj):
    """The bake must light a surface by the normal the game shades it with."""
    me = obj.data
    me.normals_split_custom_set(corner_normals(me).tolist())


# ---------------------------------------------------------------- looks

def _look(name, baking, power):
    mat = bpy.data.materials.get(('Bake ' if baking else 'Look ') + name) or bpy.data.materials.new(('Bake ' if baking else 'Look ') + name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    N, L = tree.nodes, tree.links
    out = N.new('ShaderNodeOutputMaterial')
    base = N.new('ShaderNodeAttribute')
    base.attribute_name = 'Base'
    if name == 'glass':
        sh = N.new('ShaderNodeBsdfTransparent')
        sh.inputs['Color'].default_value = (.93, .95, .95, 1)
    elif name == 'void':
        sh = N.new('ShaderNodeBsdfDiffuse'); sh.inputs['Color'].default_value = (0, 0, 0, 1)
    elif name in ('lamp', 'signal', 'screen') and baking:
        sh = N.new('ShaderNodeBsdfDiffuse'); sh.inputs['Color'].default_value = (.03, .03, .03, 1)
    elif name == 'lamp':
        # Only the lamps of the group that burns are seen in its probe: their
        # colour is all there is to tell them by, so each group has its own object index.
        sh = N.new('ShaderNodeEmission')
        L.new(base.outputs['Color'], sh.inputs['Color'])
        sh.inputs['Strength'].default_value = power
    elif name in ('signal', 'screen') or baking:
        sh = N.new('ShaderNodeBsdfDiffuse')
        L.new(base.outputs['Color'], sh.inputs['Color'])
    else:
        sh = N.new('ShaderNodeBsdfPrincipled')
        rough, metal = GLOSS.get(name, ROUGH)
        sh.inputs['Roughness'].default_value, sh.inputs['Metallic'].default_value = rough, metal
        L.new(base.outputs['Color'], sh.inputs['Base Color'])
    L.new(sh.outputs[0], out.inputs['Surface'])
    return mat


def dress(objects, baking, power=0.0):
    mats = [_look(n, baking, power) for n in NAMES]
    for obj in objects.values():
        me = obj.data
        me.materials.clear()
        for m in mats:
            me.materials.append(m)
        me.polygons.foreach_set('material_index', finishes(me))
        me.update()


def sky(scene, strength):
    """The world outside as the bake sees it: a planet by day, else black."""
    path = bpy.data.images.get('Outside')
    if path is None:
        w, h = 1024, 512
        az = -((np.arange(w) + .5) / w - .5) * 2 * math.pi             # Cycles runs longitude clockwise
        el = ((np.arange(h) + .5) / h - .5) * math.pi
        a, e = np.meshgrid(az, el)
        d = np.stack([np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)], -1)
        d = d.astype(np.float32)
        aim = lambda azimuth, elevation: np.array([math.sin(math.radians(azimuth)) * math.cos(math.radians(elevation)), math.cos(math.radians(azimuth)) * math.cos(math.radians(elevation)), math.sin(math.radians(elevation))])
        c, s = aim(*PLANET[:2]), math.sin(math.radians(PLANET[2]))
        dc = d @ c
        disc = dc * dc - (1 - s * s)
        t = dc - np.sqrt(np.maximum(disc, 0))
        n = (d * t[..., None] - c) / s
        # by full day: the hour is the game's to choose, and it sets the strength of this group by it
        day = np.clip(.55 + .45 * -(n @ c), 0, 1) * ((disc > 0) & (dc > 0))
        rgb = np.zeros((h, w, 4), np.float32); rgb[..., 3] = 1
        rgb[..., :3] = day[..., None] * np.array([.62, .80, 1.0]) * .62
        path = bpy.data.images.new('Outside', w, h, float_buffer=True, is_data=True)
        path.pixels.foreach_set(rgb.ravel()); path.update(); path.pack()
    world = scene.world or bpy.data.worlds.new('Outside')
    scene.world = world
    world.use_nodes = True
    tree = world.node_tree
    tree.nodes.clear()
    out, bg = tree.nodes.new('ShaderNodeOutputWorld'), tree.nodes.new('ShaderNodeBackground')
    env, co = tree.nodes.new('ShaderNodeTexEnvironment'), tree.nodes.new('ShaderNodeTexCoord')
    env.image = path
    # Cycles runs longitude from -y; the picture above from +x
    turn = tree.nodes.new('ShaderNodeMapping'); turn.inputs['Rotation'].default_value = (0, 0, 0)
    tree.links.new(co.outputs['Generated'], turn.inputs['Vector']); tree.links.new(turn.outputs[0], env.inputs['Vector'])
    tree.links.new(env.outputs[0], bg.inputs['Color']); tree.links.new(bg.outputs[0], out.inputs['Surface'])
    bg.inputs['Strength'].default_value = strength


CPU = False                                # build.py --cpu: leave the graphics card alone


def setup(scene, samples, denoise=False):
    import stage
    stage.setup_cycles(scene, samples, denoise, CPU)
    c = scene.cycles
    c.max_bounces, c.diffuse_bounces, c.transparent_max_bounces, c.sample_clamp_indirect = 10, 7, 12, 6.0


def lamps(kit, scene):
    import stage
    groups = stage.make_lights(kit, scene)
    for name, spots in {'window': [((WINDOW[0] + WINDOW[2]) / 2, (WINDOW[1] + WINDOW[3]) / 2, OUTER + .30, 3.9, 1.45), (0, (LOOK[1] + LOOK[3]) / 2, OUTER + .30, 4.4, 2.5)]}.items():
        for u, y, w, sx, sy in spots:
            data = bpy.data.lights.new('Portal', 'AREA')
            data.shape, data.size, data.size_y = 'RECTANGLE', sx, sy
            data.cycles.is_portal = True
            obj = bpy.data.objects.new('Portal', data)
            obj.location = B((u, y, -w))
            obj.rotation_euler = B((0, 0, 1)).to_track_quat('-Z', 'Y').to_euler()
            scene.collection.objects.link(obj)
            groups.setdefault('sky', []).append(obj)
    return groups


def burn(scene, groups, zone, group, node=None):
    """Leave only the lamps of one group of one zone alight. A lamp of 'Zone.group@Node' burns for that node alone."""
    outside = group in ('window', 'space')
    for key, objs in groups.items():
        key, _, own = key.partition('@')
        if own and own != node:
            key = ''
        for obj in objs:
            obj.hide_render = not (outside if key == 'sky' else key == zone + '.' + group)
    sky(scene, 1.0 if outside else 0.0)


# ---------------------------------------------------------------- vertex light

# longest edge before the first bake; (shortest edge, relative step) of a split
COARSE = {'panel': .30, 'wood': .22, 'dark': .40, 'floor': .30, 'carpet': .16, 'felt': .16, 'wool': .16, 'linen': .2, 'leather': .16, 'canvas': .2, 'plastic': .3, 'hull': .8, 'print': .5, 'coat': .30,
          'iron': .60, 'lagging': .40, 'zinc': 1.2}
FINE = {'panel': (.050, .15), 'wood': (.045, .16), 'floor': (.055, .14), 'carpet': (.045, .15), 'felt': (.05, .16), 'wool': (.05, .16), 'dark': (.09, .30), 'plastic': (.06, .25), 'ceramic': (.03, .3), 'coat': (.050, .15),
        'iron': (.12, .30), 'lagging': (.10, .30), 'zinc': (.20, .45)}


def refine(obj, table, factor=1.0):
    """Cut long edges while the faces are still quads; triangulate at the end."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    fin = bm.faces.layers.int.get('Finish')
    reach = [table.get(n, 9) * factor for n in NAMES]
    for _ in range(7):
        long_edges = [e for e in bm.edges if e.link_faces and e.calc_length() > min(reach[f[fin]] for f in e.link_faces)]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    rooms.unsliver(bm)
    # (a board with round corners is one face of many corners: so far only its rim was cut, and there is
    # nothing in the middle that could take light)
    for _ in range(7):
        long_edges = [e for e in bm.edges if e.link_faces and e.calc_length() > 1.25 * min(reach[f[fin]] for f in e.link_faces)]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
        rooms.unsliver(bm)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def split(obj, runs, ceiling, note, rounds=3):
    """Split edges across which the light of any group changes too fast."""
    for r in range(rounds):
        me = obj.data
        if len(me.polygons) > ceiling:
            break
        wear_normals(obj)
        vert, n = yard._loops(me), len(me.vertices)
        count = np.maximum(1, np.bincount(vert, minlength=n))
        fields = []
        for start in runs:
            start()
            e = yard._bake(obj, 'DIFFUSE', {'DIRECT', 'INDIRECT'})
            lum = np.bincount(vert, weights=e[:, :3] @ LUMA, minlength=n) / count
            fields.append((lum, .35 * float(np.mean(lum[lum > 0])) + 1e-6 if (lum > 0).any() else 1.0))
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.edges.ensure_lookup_table()
        fin = bm.faces.layers.int.get('Finish')
        shortest = [FINE.get(k, (9, 9))[0] for k in NAMES]
        step = [FINE.get(k, (9, 9))[1] for k in NAMES]
        room = (ceiling - len(me.polygons)) // 2
        picked = []
        for edge in bm.edges:
            if not edge.link_faces:
                continue
            f = edge.link_faces[0][fin]
            long = edge.calc_length()
            if long <= shortest[f]:
                continue
            i, j = edge.verts[0].index, edge.verts[1].index
            worst = 0
            for lum, level in fields:
                a, b = lum[i], lum[j]
                dark = min(a, b) < .02 * level and long < 3 * shortest[f]
                worst = max(worst, 0 if dark else abs(a - b) / (max(a, b) + level))
            if worst > step[f]:
                picked.append((worst * long, edge))
        if not picked:
            bm.free()
            break
        picked.sort(key=lambda p: -p[0])
        picked = [e for _, e in picked[:max(room, 0)]]
        bmesh.ops.subdivide_edges(bm, edges=picked, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
        rooms.unsliver(bm)
        bm.to_mesh(me)
        bm.free()
        me.update()
        note('  split', obj.name, 'round', r + 1, len(picked), 'edges ->', len(me.polygons), 'triangles')


HIDDEN = {'Shade'}        # what is out of the way while everything else is baked


def show(objects, one):
    """Leave in the picture what stands round `one` (a node, or a zone for its probe)."""
    base = lambda n: n[:-5] if n.endswith('Glass') else n
    zone, home = ZONE_OF.get(one, one), ('Cabin', 'Hall')
    for name, obj in objects.items():
        node = base(name)
        hide = node in HIDDEN and node != one
        z = ZONE_OF[node]
        hide |= (z in home) != (zone in home) or z == 'Shaft' and node != one
        obj.hide_render = hide


def trunk(scene, objects, node, own=True, reach=3):
    """More of the shaft above and below one length of it: on its own the sky falls in at either end.
    `own`: as it is now, whatever becomes of the length itself."""
    me, twins = objects[node].data, []
    me = me.copy() if own else me
    for d in range(-reach, reach + 1):
        if d:
            twin = bpy.data.objects.new('%s %d' % (node, d), me)
            twin.location = (0, 0, d * MODULE)
            scene.collection.objects.link(twin); twins.append(twin)
    return twins


def screen(scene, obj, reach=3):
    """The side of the shaft towards the car has no wall, since nobody can see one: here it keeps the sky out."""
    near = -max(v.co.y for v in obj.data.vertices) - .02
    wide = max(abs(v.co.x) for v in obj.data.vertices) + .3
    y0, y1 = -reach * MODULE, (reach + 1) * MODULE
    me = bpy.data.meshes.new('Screen')
    me.from_pydata([B(p) for p in ((-wide, y0, near), (wide, y0, near), (wide, y1, near), (-wide, y1, near))], [], [(0, 1, 2, 3)])
    me.materials.append(_look('void', True, 0))
    board = bpy.data.objects.new('Screen', me)
    scene.collection.objects.link(board)
    return board


def fell(things):
    meshes = {thing.data for thing in things}
    for thing in things:
        bpy.data.objects.remove(thing)
    for me in meshes:
        if not me.users:
            bpy.data.meshes.remove(me)


def bake(scene, objects, groups, note, draft, only=None, ceilings=None):
    """name -> dict(ao, light=[per group], range=[per group])"""
    dress(objects, True)
    setup(scene, 32 if draft else 256)
    result = {}
    lit = [n for n in objects if not n.endswith('Glass') and (not only or n in only)]
    for name in lit:
        obj, zone = objects[name], ZONE_OF[name]
        show(objects, name)
        twins = []
        if zone == 'Shaft':                    # the car is never in one place there, so its shadow is not either
            for n, other in objects.items():
                other.hide_render = n != name
            # (a landing stands among lengths that are shut in)
            twins = trunk(scene, objects, 'ShaftOpen' if name == 'ShaftOpen' else 'ShaftShut')
            if name != 'ShaftOpen':
                twins.append(screen(scene, obj))
        refine(obj, COARSE, 1.7 if draft else 1.0)
        runs = [lambda z=zone, g=g, n=name: burn(scene, groups, z, g, n) for g in GROUPS[zone]]
        if not draft:
            split(obj, runs, (ceilings or {}).get(name, 90000), note)
        wear_normals(obj)
        me = obj.data
        scene.cycles.samples = 64
        scene.world.light_settings.distance = .55
        ao = yard._share(me, yard._bake(obj, 'AO'))[:, 0]
        scene.cycles.samples = 64 if draft else 768
        got = []
        for start in runs:
            start()
            e = yard._share(me, yard._bake(obj, 'DIFFUSE', {'DIRECT', 'INDIRECT'}))
            light, open_, _ = rooms.uncover(me, e[:, :3], ao.copy())
            yard._mend(me, light)
            for c in range(3):
                light[:, c] = yard._fair(me, light[:, c], 1)
            got.append(np.clip(light, 0, None))
        _, open_, _ = rooms.uncover(me, got[0], ao.copy())
        result[name] = dict(ao=np.clip(yard._fair(me, open_), 0, 1), light=got)
        fell(twins)
        scene.cycles.samples = 32 if draft else 256
        note('baked', name, len(me.polygons), 'triangles', ' '.join('%s %.3f/%.2f' % (g, float((l @ LUMA).mean()), float(np.percentile(l @ LUMA, 99.5))) for g, l in zip(GROUPS[zone], got)))
    show(objects, 'Cabin')
    return result


# ---------------------------------------------------------------- probes

ROW = 512
PROBES = [('cabin', (5.55, 1.45, -4.25), 'Cabin'), ('lobby', (0, 1.55, -3.4), 'Hall'), ('corridor', (5.6, 1.5, -1.2), 'Hall'), ('car', (0, 1.4, 1.45), 'Car'), ('shaft', (0, 3.0, 7.2), 'Shaft')]
LAMP_IN_PROBE = 8.0                        # what the lamps of these powers and sizes give off


def probes(scene, objects, groups, out, note, draft, only=None):
    """A tile of 512 x 512 for every eye and light group: five levels of roughness
    one over the other, sqrt(radiance / range) in 8 bits. `only`: names of eyes to
    take again; the tiles of the others stay as they are in `out`."""
    setup(scene, 48 if draft else 256, denoise=True)
    data = bpy.data.cameras.new('Probe')
    data.type, data.panorama_type = 'PANO', 'EQUIRECTANGULAR'
    data.clip_start, data.clip_end = .02, 100
    cam = bpy.data.objects.new('Probe', data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    r = scene.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = 1024, 512, 100
    r.image_settings.file_format = 'HDR'
    scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.exposure = 'Standard', 'None', 0
    tiles, ranges, places, across = [], [], {}, 4
    if only:
        kept = json.loads((out / 'habitat-probe.json').read_text())
        w, h = kept['size']
        old = np.frombuffer((out / 'habitat-probe.rgb').read_bytes(), np.uint8).reshape(h, w, 3).astype(np.float32) / 255
    for name, eye, zone in PROBES:
        places[name] = dict(eye=list(eye), tile=len(tiles))
        if only and name not in only:
            assert kept['places'][name] == places[name], name + ': the kept sheet has it elsewhere'
            for _ in GROUPS[zone]:
                i = len(tiles)
                tiles.append(old[i // across * ROW:(i // across + 1) * ROW, i % across * ROW:(i % across + 1) * ROW]); ranges.append(kept['ranges'][i])
            continue
        show(objects, zone)
        for group in GROUPS[zone]:
            twins = []
            if zone == 'Shaft':
                node = 'ShaftOpen' if group == 'space' else 'ShaftShut'
                for n, obj in objects.items():
                    obj.hide_render = n != node
                twins = trunk(scene, objects, node, own=False)
            burn(scene, groups, zone, group)
            dress(objects, False, 1.0)
            _only_lamps(objects, zone + '.' + group)
            cam.location = B(eye)
            cam.rotation_euler = B((1, 0, 0)).to_track_quat('-Z', 'Y').to_euler()
            path = str(out / ('probe-%s-%s.hdr' % (name, group)))
            r.filepath = path
            bpy.ops.render.render(write_still=True)
            fell(twins)
            img = bpy.data.images.load(path, check_existing=False)
            px = np.empty(1024 * 512 * 4, np.float32)
            img.pixels.foreach_get(px)
            bpy.data.images.remove(img)
            pano = np.clip(np.nan_to_num(np.ascontiguousarray(px.reshape(512, 1024, 4)[::-1, ::-1, :3])), 0, 60)
            tile, row, previous = np.zeros((ROW, ROW, 3), np.float32), 0, None
            for i, (lw, lh, rough) in enumerate(panorama.LEVELS):
                level = panorama._shrink(np.minimum(pano, 12), lw, lh) if i == 0 else panorama._blur(panorama._shrink(pano, 128, 64) if i == 1 else previous, lw, lh, rough)
                tile[row:row + lh, :lw] = level
                row += lh
                previous = level
            top = float(np.percentile(tile, 99.97)) + 1e-4
            tiles.append(np.sqrt(np.clip(tile / top, 0, 1))); ranges.append(round(top, 5))
            note('probe', name, group, 'mean %.3f top %.2f' % (float(pano.mean()), top))
    bpy.data.objects.remove(cam)
    sheet = np.zeros((ROW * math.ceil(len(tiles) / across), ROW * across, 3), np.float32)
    for i, t in enumerate(tiles):
        sheet[i // across * ROW:(i // across + 1) * ROW, i % across * ROW:(i % across + 1) * ROW] = t
    raw = np.round(sheet * 255).astype(np.uint8)
    (out / 'habitat-probe.rgb').write_bytes(raw.tobytes())
    meta = dict(size=[raw.shape[1], raw.shape[0]], ranges=ranges, places=places)
    (out / 'habitat-probe.json').write_text(json.dumps(meta))
    return meta


def _only_lamps(objects, key):
    """Lens faces of other groups go dark: the tone byte of a lens names its group."""
    number = LENS.index(key) if key in LENS else -1
    mat = bpy.data.materials['Look lamp']
    tree = mat.node_tree
    N, L = tree.nodes, tree.links
    glow = next(n for n in N if n.type == 'EMISSION')
    base = next(n for n in N if n.type == 'ATTRIBUTE')
    near = N.new('ShaderNodeMath'); near.operation = 'COMPARE'
    near.inputs[1].default_value, near.inputs[2].default_value = number / 16, .02
    L.new(base.outputs['Alpha'], near.inputs[0])
    gain = N.new('ShaderNodeMath'); gain.operation = 'MULTIPLY'; gain.inputs[1].default_value = LAMP_IN_PROBE
    L.new(near.outputs[0], gain.inputs[0]); L.new(gain.outputs[0], glow.inputs['Strength'])




# ---------------------------------------------------------------- package

def package(path, names, objects, result, extras, note):
    blob, views, accessors, meshes, nodes, total = bytearray(), [], [], [], [], 0

    def accessor(data, component, kind, normalized=False, target=34962, **extra):
        while len(blob) % 4:
            blob.append(0)
        raw = data.tobytes()
        view = dict(buffer=0, byteOffset=len(blob), byteLength=len(raw), target=target)
        if target == 34962:
            view['byteStride'] = data.dtype.itemsize * data.shape[1]
        views.append(view); blob.extend(raw)
        accessors.append(dict(bufferView=len(views) - 1, componentType=component, count=len(data), type=kind, **({'normalized': True} if normalized else {}), **extra))
        return len(accessors) - 1

    table = moves()
    ranges = extras.setdefault('ranges', {})
    for name in names:
        obj = objects.get(name)
        if obj is None:
            continue
        me = obj.data
        vert, fin = yard._loops(me), finishes(me)
        if len(me.loops) != len(me.polygons) * 3:
            bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.to_mesh(me); bm.free(); me.update()
            vert, fin = yard._loops(me), finishes(me)
        n = len(vert)
        corner_fin = np.repeat(fin, 3)
        co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co)
        pos = to_game(co.reshape(-1, 3)[vert]).astype(np.float64)
        nrm = to_game(corner_normals(me))
        base = np.empty(n * 4, np.float32); me.color_attributes['Base'].data.foreach_get('color', base); base = base.reshape(-1, 4)
        uv = np.empty(n * 2, np.float32); me.uv_layers['Sheet'].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
        base_name = name[:-5] if name.endswith('Glass') else name
        spec = table.get(base_name)
        pivot = np.array([spec['pivot'][0], spec['pivot'][1], -spec['pivot'][2]]) if spec else np.zeros(3)
        pos = pos - pivot
        lo, hi = pos.min(axis=0), pos.max(axis=0)
        scale = float(max(hi - lo)) / 2 / 32000 + 1e-9
        mid = (lo + hi) / 2
        unlit = np.isin(corner_fin, [ID[u] for u in UNLIT])
        colour, info = np.zeros((n, 4), np.uint8), np.zeros((n, 4), np.uint8)
        r = result.get(name)
        ao = r['ao'] if r else np.ones(n)
        colour[:, :3] = np.round(np.where(unlit[:, None], np.clip(base[:, :3], 0, 1), np.sqrt(np.clip(base[:, :3], 0, 1))) * 255)
        colour[:, 3] = np.round(np.clip(ao, 0, 1) * 255)
        info[:, 0] = corner_fin
        info[:, 1] = 0 if name.startswith('Quilt') else np.round(np.clip(yard.wear(me), 0, 1) * 255)
        info[:, 2] = np.round(np.clip(base[:, 3], 0, 1) * 255)
        # sheet coordinates of a face are brought near nought by whole tiles of 1.2 m, which every map repeats in
        page = np.isin(corner_fin, [ID['screen'], ID['photo']])
        tri = uv.reshape(-1, 3, 2)
        near = np.round(tri.mean(axis=1, keepdims=True) / 1.2) * 1.2
        uv = np.where(page[:, None], uv, (tri - near).reshape(-1, 2))
        record = [np.round((pos - mid) / scale).astype(np.int16), np.zeros((n, 1), np.int16),
                  np.concatenate([np.round(np.clip(nrm, -1, 1) * 127).astype(np.int8), np.zeros((n, 1), np.int8)], axis=1).copy().view(np.int16),
                  colour.view(np.int16), info.view(np.int16), np.round(np.clip(uv * SHEET_STEP, -32767, 32767)).astype(np.int16)]
        streams = []
        zone = GROUPS[ZONE_OF[base_name]]
        tops = []
        for i in range(len(zone)):
            e = r['light'][i] if r else np.zeros((n, 3), np.float32)
            e = np.where(unlit[:, None], 0, e)
            lum = e @ LUMA
            top = max(1e-4, float(np.percentile(lum, 99.9)) * 1.15)
            v = np.round(np.sqrt(np.clip(lum / top, 0, 1)) * 4095).astype(np.int64) * 16
            total_ = np.maximum(e.sum(axis=1), 1e-7)
            s = np.zeros((n, 4), np.uint8)
            s[:, 0], s[:, 1] = v >> 8, v & 255
            s[:, 2], s[:, 3] = np.round(np.clip(e[:, 0] / total_, 0, 1) * 255), np.round(np.clip(e[:, 2] / total_, 0, 1) * 255)
            streams.append(s); tops.append(round(top, 6))
        ranges[name] = tops
        packed = np.ascontiguousarray(np.concatenate(record + [s.view(np.int16) for s in streams], axis=1))
        keyed = packed.view(np.dtype((np.void, packed.shape[1] * 2))).ravel()
        _, first, inverse = np.unique(keyed, return_index=True, return_inverse=True)
        index = inverse.ravel().astype('<u4').reshape(-1, 3)
        index = index[(index[:, 0] != index[:, 1]) & (index[:, 1] != index[:, 2]) & (index[:, 0] != index[:, 2])]
        packed = packed[first]
        p16 = packed[:, 0:4]
        attrs = dict(POSITION=accessor(p16, 5122, 'VEC3', min=p16[:, :3].min(axis=0).tolist(), max=p16[:, :3].max(axis=0).tolist()),
                     NORMAL=accessor(packed[:, 4:6].copy().view(np.int8), 5120, 'VEC3', True),
                     COLOR_0=accessor(packed[:, 6:8].copy().view(np.uint8), 5121, 'VEC4', True),
                     _INFO=accessor(packed[:, 8:10].copy().view(np.uint8), 5121, 'VEC4', True),
                     _SHEET=accessor(packed[:, 10:12].copy(), 5122, 'VEC2'))
        for i in range(len(zone)):
            attrs['_LIGHT%d' % i] = accessor(packed[:, 12 + 2 * i:14 + 2 * i].copy().view(np.uint8), 5121, 'VEC4', True)
        meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=accessor(index.reshape(-1, 1), 5125, 'SCALAR', target=34963), mode=4)]))
        nodes.append(dict(name=name, mesh=len(meshes) - 1, translation=[float(v) for v in mid + pivot], scale=[scale] * 3))
        total += len(index)
        note('  %-14s %7d verts %7d tris' % (name, len(first), len(index)))
    gltf = dict(asset=dict(version='2.0', generator='tianque/habitat'), extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'],
                scene=0, scenes=[dict(nodes=list(range(len(nodes))), extras=extras)], nodes=nodes, meshes=meshes, accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(gltf, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    blob += b'\0' * (-len(blob) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(blob)))
        f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
        f.write(struct.pack('<II', len(blob), 0x004E4942) + blob)
    note('wrote', path.name, '%.1f MiB' % (path.stat().st_size / 2 ** 20), total, 'triangles')
