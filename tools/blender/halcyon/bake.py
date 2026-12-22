"""Cycles bakes, stored per vertex so they cost no texture memory and hold at
any distance:

  exterior  ambient occlusion  -> paint attribute B (as occlusion, 0 = open)
  interior  diffuse irradiance -> colour attribute `Light`, sqrt(E / RANGE)
            (direct + bounced light from every modelled lamp; the packer
            renames it to the custom attribute _IRRADIANCE)
  flight deck  view of the outside through the glazing -> paint attribute B
            (as its complement, 0 = nothing in the way)
"""
import bmesh
import bpy
import numpy as np

RANGE = 8.0


def canopy_clearance(hull, cockpit):
    """Metric UV.x on the glazing: distance to the real inner gasket.
    The various frames follow the loft, including the raked side posts."""
    from mathutils.bvhtree import BVHTree
    frame = cockpit.data
    rubber = frame.materials.find('rubber')
    seals = [tuple(p.vertices) for p in frame.polygons if p.material_index == rubber]
    assert rubber >= 0 and seals
    to_hull = hull.matrix_world.inverted() @ cockpit.matrix_world
    bvh = BVHTree.FromPolygons([to_hull @ v.co for v in frame.vertices], seals)
    shell = hull.data
    uv = shell.uv_layers['Metric']
    glass = shell.materials.find('glass')
    assert glass >= 0
    distances = {}
    for polygon in shell.polygons:
        if polygon.material_index != glass:
            continue
        for loop in polygon.loop_indices:
            i = shell.loops[loop].vertex_index
            if i not in distances:
                distances[i] = min(1.0, bvh.find_nearest(shell.vertices[i].co)[3])
            uv.data[loop].uv = (distances[i], 0)


def refine(obj, max_edge=0.22, passes=4):
    """Split long edges so a flat face has enough vertices to carry lighting."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    for _ in range(passes):
        long_edges = [e for e in bm.edges if e.calc_length() > max_edge]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(obj.data)
    bm.free()


def bake_wear(obj, gain=2.4):
    """Convexity per vertex into paint alpha: where paint chips first.  A
    bevelled edge, a groove lip and a corner stand proud of their neighbours;
    a flat or concave vertex scores zero."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.normal_update()
    wear = np.zeros(len(bm.verts), dtype=np.float32)
    for v in bm.verts:
        if not v.link_edges:
            continue
        n = v.normal
        acc = 0.0
        for e in v.link_edges:
            d = e.other_vert(v).co - v.co
            L = d.length
            if L > 1e-9:
                acc += n.dot(d) / L
        wear[v.index] = max(0.0, min(1.0, -acc / len(v.link_edges) * gain))
    bm.free()
    vert = np.zeros(len(me.loops), dtype=np.int64)
    me.loops.foreach_get('vertex_index', vert)
    paint = _paint(me)
    # Convexity belongs to the rolled edge, not to every face meeting it.
    # Interpolating a corner's wear across a metre-wide skin produced large
    # peppered outlines on every otherwise smooth cover and cabinet.
    starts = np.empty(len(me.polygons), np.int32)
    counts = np.empty_like(starts)
    area = np.empty(len(starts), np.float32)
    me.polygons.foreach_get('loop_start', starts)
    me.polygons.foreach_get('loop_total', counts)
    me.polygons.foreach_get('area', area)
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    corners = co.reshape(-1,3)[vert]
    following = np.roll(np.arange(len(vert)), -1)
    following[starts + counts - 1] = starts
    longest = np.maximum.reduceat(np.linalg.norm(corners[following]-corners, axis=1), starts)
    breadth = 2 * area / np.maximum(longest, 1e-7)
    edge_weight = np.minimum(1, .016 / np.maximum(breadth, .016)) ** 2
    paint[:, 3] = wear[vert] * np.repeat(edge_weight, counts)
    me.color_attributes['Color'].data.foreach_set('color', paint.ravel())
    print('  wear %-21s mean %.3f' % (obj.name, float(paint[:, 3].mean())))


def setup(scene, samples):
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == 'OPTIX'
    scene.cycles.device = 'GPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 4
    if scene.world is None:
        scene.world = bpy.data.worlds.new('bake')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.0


def _bake(obj, attr, bake_type, pass_filter=None):
    me = obj.data
    ca = me.color_attributes
    if attr in ca:
        ca.remove(ca[attr])
    layer = ca.new(attr, 'FLOAT_COLOR', 'CORNER')
    ca.active_color = layer
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    kw = dict(type=bake_type, target='VERTEX_COLORS')
    if pass_filter:
        kw['pass_filter'] = pass_filter
    bpy.ops.object.bake(**kw)
    data = np.zeros(len(me.loops) * 4, dtype=np.float32)
    ca[attr].data.foreach_get('color', data)
    return data.reshape(-1, 4)


def _share(me, values):
    """Average a per-corner bake over the corners that share a vertex AND a
    shading normal.  Hard edges keep their step in light; smooth surfaces get
    one value per vertex, so the exporter can weld them again."""
    n = len(me.loops)
    vert = np.zeros(n, dtype=np.int64)
    me.loops.foreach_get('vertex_index', vert)
    nrm = np.zeros(n * 3, dtype=np.float32)
    me.corner_normals.foreach_get('vector', nrm)
    q = np.round(nrm.reshape(-1, 3) * 24).astype(np.int64) + 32
    key = ((vert * 64 + q[:, 0]) * 64 + q[:, 1]) * 64 + q[:, 2]
    _, inverse = np.unique(key, return_inverse=True)
    count = np.bincount(inverse).astype(np.float32)
    out = np.empty_like(values)
    for c in range(values.shape[1]):
        out[:, c] = (np.bincount(inverse, weights=values[:, c]) / count)[inverse]
    return out


def _fair(me, corner, passes=3, weight=0.6):
    """Relax a per-corner value over the mesh edges. A frame member lying on
    the skin buries one row of vertices; on long sheared skin triangles that
    single dark row reads as a row of teeth. Steps across hard edges are kept:
    only each vertex's mean moves."""
    n = len(me.vertices)
    vert = np.zeros(len(me.loops), dtype=np.int64)
    me.loops.foreach_get('vertex_index', vert)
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


def _settle(me, values, passes=3, weight=0.5):
    """Take the sampling noise out of a light bake on curved skins, where one
    vertex off its neighbours draws a crease. Only vertices inside a smooth
    surface move: flat panels and hard edges keep the light they were given."""
    smooth = np.zeros(len(me.polygons), dtype=bool)
    me.polygons.foreach_get('use_smooth', smooth)
    total = np.zeros(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get('loop_total', total)
    vert = np.zeros(len(me.loops), dtype=np.int64)
    me.loops.foreach_get('vertex_index', vert)
    edges = np.zeros(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get('vertices', edges)
    sharp = np.zeros(len(me.edges), dtype=bool)
    me.edges.foreach_get('use_edge_sharp', sharp)
    held = np.zeros(len(me.vertices), dtype=bool)
    held[vert[~np.repeat(smooth, total)]] = True
    held[edges.reshape(-1, 2)[sharp].ravel()] = True
    out = values.copy()
    for c in range(3):
        fair = _fair(me, values[:, c], passes, weight)
        out[:, c] = np.where(held[vert], values[:, c], np.maximum(0.0, fair))
    return out


def _paint(me):
    data = np.zeros(len(me.loops) * 4, dtype=np.float32)
    me.color_attributes['Color'].data.foreach_get('color', data)
    return data.reshape(-1, 4)


def bake_occlusion(scene, objs, samples=96, distance=1.2):
    setup(scene, samples)
    scene.world.light_settings.distance = distance
    for obj in objs:
        me = obj.data
        ao = _bake(obj, 'AO_tmp', 'AO')
        paint = _paint(me)
        paint[:, 2] = np.clip(_fair(me, 1.0 - _share(me, ao)[:, 0]), 0.0, 1.0)
        # Fitted panels bring their own: sparse rays on wide triangles leave blotches.
        known = me.attributes.get('Shade')
        if known:
            shade = np.zeros(len(me.loops), dtype=np.float32)
            known.data.foreach_get('value', shade)
            paint[:, 2] = np.where(shade > 0.5, np.clip(shade - 1.0, 0.0, 1.0), paint[:, 2])
            me.attributes.remove(known)
        me.color_attributes['Color'].data.foreach_set('color', paint.ravel())
        me.color_attributes.remove(me.color_attributes['AO_tmp'])
        me.color_attributes.active_color = me.color_attributes['Color']
        print('  occlusion %-16s mean %.3f  open %.2f  closed %.2f' % (obj.name, float(paint[:, 2].mean()), float((paint[:, 2] < 0.1).mean()), float((paint[:, 2] > 0.9).mean())))


def bake_soot(obj, sources, strength=0.9):
    """Exhaust staining into the occlusion channel: a soft patch round each
    source with a streak dragged aft (+z in game space)."""
    me = obj.data
    co = np.zeros(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    wm = np.array(obj.matrix_world, dtype=np.float32)
    world = co @ wm[:3, :3].T + wm[:3, 3]
    game = np.stack([world[:, 0], world[:, 2], -world[:, 1]], axis=1)      # blender -> game
    soot = np.zeros(len(game), dtype=np.float32)
    for (pos, radius, streak) in sources:
        d = game - np.array(pos, dtype=np.float32)
        t = np.clip(d[:, 2], 0.0, streak)
        q = d.copy()
        q[:, 2] -= t
        dist2 = (q * q).sum(axis=1)
        soot += np.exp(-dist2 / (radius * radius)) * (1.0 - 0.65 * t / max(streak, 1e-3))
    soot = np.clip(soot, 0.0, 1.0) * strength
    vert = np.zeros(len(me.loops), dtype=np.int64)
    me.loops.foreach_get('vertex_index', vert)
    paint = _paint(me)
    paint[:, 2] = np.maximum(paint[:, 2], soot[vert])
    me.color_attributes['Color'].data.foreach_set('color', paint.ravel())
    print('  soot %-21s max %.2f' % (obj.name, float(soot.max())))


def bake_daylight(scene, objs, samples=96):
    """What the canopy lets in. An even white surround lights the flight deck
    through clear glazing with every lamp out; the game multiplies the result
    by the sky it is flying under, so a footwell stays dark at noon."""
    setup(scene, samples)
    background = scene.world.node_tree.nodes['Background']
    background.inputs[0].default_value = (1, 1, 1, 1)
    background.inputs[1].default_value = 1.0
    lamps = [ob for ob in scene.objects if ob.type == 'LIGHT' and not ob.hide_render]
    for ob in lamps:
        ob.hide_render = True
    undo = []
    for m in bpy.data.materials:
        if not m.use_nodes:
            continue
        tree = m.node_tree
        for node in tree.nodes:
            for key, value in (('Emission Strength', 0.0), ('Metallic', 0.0), ('Strength', 0.0)):
                socket = node.inputs.get(key) if node.type in ('BSDF_PRINCIPLED', 'EMISSION') else None
                if socket:
                    undo.append((socket, socket.default_value))
                    socket.default_value = value
        if m.name in ('glass', 'hudGlass'):
            out = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
            before = out.inputs['Surface'].links[0].from_socket
            clear = tree.nodes.new('ShaderNodeBsdfTransparent')
            tree.links.new(clear.outputs[0], out.inputs['Surface'])
            undo.append((tree, out, before, clear))
    for obj in objs:
        me = obj.data
        light = _settle(me, _share(me, _bake(obj, 'Sky_tmp', 'DIFFUSE', {'DIRECT', 'INDIRECT'})))[:, :3].mean(axis=1)
        paint = _paint(me)
        paint[:, 2] = 1.0 - np.clip(light, 0.0, 1.0)
        me.color_attributes['Color'].data.foreach_set('color', paint.ravel())
        me.color_attributes.remove(me.color_attributes['Sky_tmp'])
        me.color_attributes.active_color = me.color_attributes['Color']
        print('  daylight %-17s mean %.3f max %.3f' % (obj.name, float(light.mean()), float(light.max())))
    for item in undo:
        if len(item) == 2:
            item[0].default_value = item[1]
        else:
            tree, out, before, clear = item
            tree.links.new(before, out.inputs['Surface'])
            tree.nodes.remove(clear)
    for ob in lamps:
        ob.hide_render = False
    background.inputs[1].default_value = 0.0


def bake_irradiance(scene, objs, samples=192):
    setup(scene, samples)
    # every surface must report the light ARRIVING on it, so metals get a
    # diffuse lobe for the duration of the bake
    saved = []
    for m in bpy.data.materials:
        if not m.use_nodes:
            continue
        b = m.node_tree.nodes.get('Principled BSDF')
        if b is None:
            continue
        saved.append((b, b.inputs['Metallic'].default_value))
        b.inputs['Metallic'].default_value = 0.0
    for obj in objs:
        me = obj.data
        e = _bake(obj, 'Light', 'DIFFUSE', {'DIRECT', 'INDIRECT'})
        e = _settle(me, _share(me, e))
        e[:, :3] = np.sqrt(np.clip(e[:, :3] / RANGE, 0.0, 1.0))
        e[:, 3] = 1.0
        me.color_attributes['Light'].data.foreach_set('color', e.ravel())
        me.color_attributes.active_color = me.color_attributes['Color']
        print('  irradiance %-14s mean %.3f max %.3f' % (obj.name, float(e[:, :3].mean()), float(e[:, :3].max())))
    for b, v in saved:
        b.inputs['Metallic'].default_value = v
