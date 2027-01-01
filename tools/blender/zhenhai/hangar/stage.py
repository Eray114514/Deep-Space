"""Blender side of the build: meshes, look-development materials, lamps and
review renders. Game space maps to Blender as (x, -z, y)."""
import math

import bpy
import numpy as np
from mathutils import Vector

from kit import FINISH, LAMP_GAIN

# roughness, metallic used by the review renders and the reflection probe
SURFACE = {
    'steel': (0.48, 0.0), 'floor': (0.36, 0.0), 'tread': (0.38, 0.75), 'metal': (0.30, 1.0),
    'rubber': (0.85, 0.0), 'tarp': (0.88, 0.0), 'paint': (0.50, 0.0), 'panel': (0.66, 0.0),
    'hazard': (0.52, 0.0), 'grate': (0.55, 0.5), 'void': (1.0, 0.0),
}
EMITTERS = {'lamp': LAMP_GAIN, 'beacon': LAMP_GAIN, 'screen': 3.0}
# Decals lie a few millimetres over another surface. They must not shade it.
OVERLAY = {'paint'}


def G(p):
    return Vector((p[0], -p[2], p[1]))


def to_blender(a):
    a = np.asarray(a, dtype=np.float64)
    return a[:, [0, 2, 1]] * np.array([[1.0, -1.0, 1.0]])


def to_game(a):
    return a[:, [0, 2, 1]] * np.array([[1.0, 1.0, -1.0]], dtype=a.dtype)


def setup_cycles(scene, samples, denoise=False, cpu=False):
    scene.render.engine = 'CYCLES'
    if not cpu:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'OPTIX'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'OPTIX'
    c = scene.cycles
    c.device = 'CPU' if cpu else 'GPU'
    c.samples = samples
    c.use_adaptive_sampling = False
    c.use_denoising = denoise
    if denoise:
        c.denoiser = 'OPENIMAGEDENOISE' if cpu else 'OPTIX'
    c.max_bounces = 8
    c.diffuse_bounces = 5
    c.glossy_bounces = 3
    c.transmission_bounces = 4
    c.transparent_max_bounces = 6
    c.caustics_reflective = False
    c.caustics_refractive = False
    c.sample_clamp_indirect = 12.0
    c.use_light_tree = True
    if scene.world is None:
        scene.world = bpy.data.worlds.new('Vacuum')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.0


def _nodes(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    return mat, tree


def _look(fin, bake):
    """One Cycles material per finish. The bake variants are pure diffuse so
    every surface reports the light arriving on it."""
    mat, tree = _nodes(('Bake ' if bake else 'Look ') + fin)
    N, L = tree.nodes, tree.links
    out = N.new('ShaderNodeOutputMaterial')
    base = N.new('ShaderNodeAttribute')
    base.attribute_type = 'GEOMETRY'
    base.attribute_name = 'Base'
    colour = base.outputs['Color']
    if fin == 'hazard':
        # Same rule as the game shader: black bars across x + y + z.
        geo = N.new('ShaderNodeNewGeometry')
        split = N.new('ShaderNodeSeparateXYZ')
        L.new(geo.outputs['Position'], split.inputs[0])
        a = N.new('ShaderNodeMath'); a.operation = 'ADD'
        b = N.new('ShaderNodeMath'); b.operation = 'SUBTRACT'
        L.new(split.outputs['X'], a.inputs[0]); L.new(split.outputs['Z'], a.inputs[1])
        L.new(a.outputs[0], b.inputs[0]); L.new(split.outputs['Y'], b.inputs[1])
        k = N.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; k.inputs[1].default_value = 1 / 0.9
        L.new(b.outputs[0], k.inputs[0])
        f = N.new('ShaderNodeMath'); f.operation = 'FRACT'
        L.new(k.outputs[0], f.inputs[0])
        s = N.new('ShaderNodeMath'); s.operation = 'GREATER_THAN'; s.inputs[1].default_value = 0.5
        L.new(f.outputs[0], s.inputs[0])
        mix = N.new('ShaderNodeMix'); mix.data_type = 'RGBA'
        L.new(s.outputs[0], mix.inputs['Factor'])
        L.new(colour, mix.inputs['A'])
        mix.inputs['B'].default_value = (0.014, 0.014, 0.016, 1)
        colour = mix.outputs['Result']
    if fin == 'glass':
        if bake:
            sh = N.new('ShaderNodeBsdfTransparent')
            L.new(sh.outputs[0], out.inputs['Surface'])
        else:
            path = N.new('ShaderNodeLightPath')
            clear = N.new('ShaderNodeBsdfTransparent')
            clear.inputs['Color'].default_value = (0.82, 0.90, 0.92, 1)
            gloss = N.new('ShaderNodeBsdfGlossy')
            gloss.inputs['Roughness'].default_value = 0.03
            fres = N.new('ShaderNodeFresnel')
            fres.inputs['IOR'].default_value = 1.5
            keep = N.new('ShaderNodeMath'); keep.operation = 'MULTIPLY'
            L.new(fres.outputs[0], keep.inputs[0]); L.new(path.outputs['Is Camera Ray'], keep.inputs[1])
            mix = N.new('ShaderNodeMixShader')
            L.new(keep.outputs[0], mix.inputs[0])
            L.new(clear.outputs[0], mix.inputs[1]); L.new(gloss.outputs[0], mix.inputs[2])
            L.new(mix.outputs[0], out.inputs['Surface'])
        return mat
    if fin in EMITTERS:
        if bake:
            sh = N.new('ShaderNodeBsdfDiffuse')
            sh.inputs['Color'].default_value = (0.02, 0.02, 0.02, 1)
            L.new(sh.outputs[0], out.inputs['Surface'])
        else:
            # Real lamps light the scene; the lens only has to be seen.
            path = N.new('ShaderNodeLightPath')
            seen = N.new('ShaderNodeMath'); seen.operation = 'MAXIMUM'
            L.new(path.outputs['Is Camera Ray'], seen.inputs[0]); L.new(path.outputs['Is Glossy Ray'], seen.inputs[1])
            gain = N.new('ShaderNodeMath'); gain.operation = 'MULTIPLY'; gain.inputs[1].default_value = EMITTERS[fin]
            L.new(seen.outputs[0], gain.inputs[0])
            sh = N.new('ShaderNodeEmission')
            L.new(colour, sh.inputs['Color']); L.new(gain.outputs[0], sh.inputs['Strength'])
            L.new(sh.outputs[0], out.inputs['Surface'])
        return mat
    if bake:
        sh = N.new('ShaderNodeBsdfDiffuse')
        L.new(colour, sh.inputs['Color'])
    else:
        sh = N.new('ShaderNodeBsdfPrincipled')
        rough, metal = SURFACE[fin]
        sh.inputs['Roughness'].default_value = rough
        sh.inputs['Metallic'].default_value = metal
        L.new(colour, sh.inputs['Base Color'])
        if fin in ('floor', 'steel', 'panel', 'tread', 'metal'):
            # A little breakup so review renders do not read as plastic.
            tex = N.new('ShaderNodeTexNoise')
            tex.inputs['Scale'].default_value = 0.35 if fin == 'floor' else 1.3
            tex.inputs['Detail'].default_value = 9
            tex.inputs['Roughness'].default_value = 0.7
            ramp = N.new('ShaderNodeMapRange')
            ramp.inputs['From Min'].default_value = 0.3; ramp.inputs['From Max'].default_value = 0.7
            ramp.inputs['To Min'].default_value = rough - (0.16 if fin == 'floor' else 0.08)
            ramp.inputs['To Max'].default_value = rough + 0.2
            L.new(tex.outputs['Fac'], ramp.inputs['Value'])
            L.new(ramp.outputs['Result'], sh.inputs['Roughness'])
    L.new(sh.outputs[0], out.inputs['Surface'])
    return mat


def materials(bake):
    return {fin: _look(fin, bake) for fin in FINISH}


def assign(objects, bake):
    mats = materials(bake)
    for obj in objects:
        obj.data.materials.clear()
        obj.data.materials.append(mats[obj['finish']])


def build_objects(kit, scene, note=print):
    """One mesh per (group, finish) batch, welded, with hard edges kept."""
    objects = []
    for (group, fin), b in sorted(kit.batches.items()):
        if not b.faces:
            continue
        pts = np.round(np.asarray(b.pts, dtype=np.float64), 4)
        verts, lookup = np.unique(pts, axis=0, return_inverse=True)
        lookup = lookup.ravel()
        faces = []
        cols = []
        for f, c in zip(b.faces, b.cols):
            g = [int(lookup[i]) for i in f]
            # drop corners collapsed by the weld
            g = [v for k, v in enumerate(g) if v != g[k - 1]]
            if len(set(g)) >= 3:
                faces.append(g)
                cols.append(c)
        name = group + ' / ' + fin
        me = bpy.data.meshes.new(name)
        me.from_pydata(to_blender(verts).tolist(), [], faces)
        lengths = np.fromiter((len(f) for f in faces), dtype=np.int32, count=len(faces))
        rgba = np.ones((int(lengths.sum()), 4), dtype=np.float32)
        rgba[:, :3] = np.repeat(np.asarray(cols, dtype=np.float32), lengths, axis=0)
        layer = me.color_attributes.new(name='Base', type='FLOAT_COLOR', domain='CORNER')
        layer.data.foreach_set('color', rgba.ravel())
        me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), dtype=bool))
        me.validate(verbose=False)
        me.update()
        me.set_sharp_from_angle(angle=0.62)
        obj = bpy.data.objects.new(name, me)
        obj['finish'] = fin
        obj['group'] = group
        coll = bpy.data.collections.get(group)
        if coll is None:
            coll = bpy.data.collections.new(group)
            scene.collection.children.link(coll)
        coll.objects.link(obj)
        if fin in OVERLAY:
            obj.visible_shadow = False
            obj.visible_diffuse = False
        if fin == 'glass':
            obj.visible_shadow = False
            obj.visible_diffuse = False
        objects.append(obj)
        note('mesh', name, len(me.vertices), 'verts', len(me.polygons), 'faces')
    return objects


def make_lights(kit, scene):
    """Cycles lamps for every modelled fixture, grouped for separate bakes."""
    groups = {}
    for i, l in enumerate(kit.lights):
        kind = l['kind']
        data = bpy.data.lights.new('L%d' % i, {'spot': 'SPOT', 'area': 'AREA', 'point': 'POINT'}[kind])
        data.color = l['colour']
        data.energy = l['power']
        if kind == 'spot':
            data.spot_size = l['spread']
            data.spot_blend = l['blend']
            data.shadow_soft_size = l['size']
        elif kind == 'point':
            data.shadow_soft_size = l['size']
        else:
            if l['size_y']:
                data.shape = 'RECTANGLE'
                data.size = l['size']
                data.size_y = l['size_y']
            else:
                data.shape = 'DISK'
                data.size = l['size']
            data.spread = l['spread']
        obj = bpy.data.objects.new(data.name, data)
        obj.location = G(l['pos'])
        aim = G(l['aim'])
        if kind == 'area' and l['size_y']:
            # local X (size) follows `across`, the lamp shines along local -Z
            from mathutils import Matrix
            z = -aim.normalized()
            x = G(l['across'])
            x = (x - z * x.dot(z)).normalized()
            y = z.cross(x)
            obj.rotation_euler = Matrix((x, y, z)).transposed().to_euler()
        else:
            obj.rotation_euler = aim.to_track_quat('-Z', 'Y').to_euler()
        obj.visible_camera = False
        obj.visible_glossy = False
        name = 'Lamps ' + l['group']
        coll = bpy.data.collections.get(name)
        if coll is None:
            coll = bpy.data.collections.new(name)
            scene.collection.children.link(coll)
        coll.objects.link(obj)
        groups.setdefault(l['group'], []).append(obj)
    return groups


def enable(groups, *names):
    for key, objs in groups.items():
        for obj in objs:
            obj.hide_render = key not in names


def render_shots(scene, shots, out, width=1600, height=900, samples=96, only=None, exposure=0.0):
    setup_cycles(scene, samples, denoise=True)
    cam = bpy.data.cameras.new('Review')
    cam.clip_start = 0.05
    cam.clip_end = 2000
    cam.sensor_width = 36
    obj = bpy.data.objects.new('Review', cam)
    scene.collection.objects.link(obj)
    scene.camera = obj
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'JPEG'
    scene.render.image_settings.quality = 92
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.view_settings.exposure = exposure
    for name, eye, aim, lens in shots:
        if only and name not in only:
            continue
        obj.location = G(eye)
        obj.rotation_euler = (G(aim) - G(eye)).to_track_quat('-Z', 'Y').to_euler()
        cam.lens = lens
        scene.render.filepath = str(out / ('cycles-' + name + '.jpg'))
        bpy.ops.render.render(write_still=True)
        print('shot', name, flush=True)
    bpy.data.objects.remove(obj)


def sky(scene, lamps, opened, strength=1.0):
    """What the open door looks out on in review renders: the lit ocean world
    filling the lower half of the view, black above its limb."""
    world = scene.world or bpy.data.worlds.new('Vacuum')
    scene.world = world
    world.use_nodes = True
    tree = world.node_tree
    tree.nodes.clear()
    out = tree.nodes.new('ShaderNodeOutputWorld')
    bg = tree.nodes.new('ShaderNodeBackground')
    tree.links.new(bg.outputs[0], out.inputs['Surface'])
    if not opened:
        bg.inputs['Strength'].default_value = 0.0
        return
    coord = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coord.outputs['Generated'], split.inputs[0])
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    e = ramp.color_ramp.elements
    e[0].position = 0.40
    e[0].color = (0.10, 0.22, 0.46, 1)
    e[1].position = 0.47
    e[1].color = (0, 0, 0, 1)
    limb = e.new(0.455)
    limb.color = (0.55, 0.75, 1.0, 1)
    scale = tree.nodes.new('ShaderNodeMapRange')
    scale.inputs['From Min'].default_value = -1
    scale.inputs['From Max'].default_value = 1
    tree.links.new(split.outputs['Z'], scale.inputs['Value'])
    tree.links.new(scale.outputs['Result'], ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = strength
