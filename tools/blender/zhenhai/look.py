"""Review frames of the raw meshes, before any bake.

  blender -b -P look.py -- shot,shot [Name,Name...] [prefix]
"""
import sys
import time
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
import layout

root = Path(__file__).resolve().parents[3]
args = sys.argv[sys.argv.index('--') + 1:]
shots = args[0].split(',')
only = args[1].split(',') if len(args) > 1 and args[1] != '-' else None
prefix = args[2] if len(args) > 2 else ''
K = .001
started = time.monotonic()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
mat = bpy.data.materials.new('Yard')
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes['Principled BSDF']
for name, socket in (('Col', 'Base Color'), ('Emit', 'Emission Color')):
    node = nt.nodes.new('ShaderNodeAttribute')
    node.attribute_name = name
    nt.links.new(node.outputs['Color'], bsdf.inputs[socket])
bsdf.inputs['Emission Strength'].default_value = 1.
bsdf.inputs['Roughness'].default_value = .5
bsdf.inputs['Metallic'].default_value = .2
swap = lambda p: np.stack([p[:, 0], -p[:, 2], p[:, 1]], axis=1)
for path in sorted((root / 'assets-src' / 'zhenhai' / 'raw').glob('*.npz')):
    if only and path.stem.split('_')[0] not in only: continue
    d = np.load(path)
    coat, tris = d['coat'], d['tris']
    me = bpy.data.meshes.new(path.stem)
    me.vertices.add(len(d['pos']))
    local = np.array([layout.GX, layout.GY, layout.GZ]) if path.stem.split('_')[0] in layout.LOCAL else 0.
    me.vertices.foreach_set('co', swap((d['pos'] + local) * K).astype('f').ravel())
    me.loops.add(tris.size)
    me.loops.foreach_set('vertex_index', tris.astype('i').ravel())
    me.polygons.add(len(tris))
    me.polygons.foreach_set('loop_start', np.arange(len(tris), dtype='i') * 3)
    me.update(calc_edges=False)
    kind = coat[:, 3]
    col, emit = np.ones((len(coat), 4), 'f'), np.zeros((len(coat), 4), 'f')
    col[:, :3] = coat[:, :3]
    glass = (kind > .5) & (kind < 1.5)
    col[glass, :3] = (.03, .035, .045)
    emit[glass, :3] = 0.
    lamp = kind < -.5
    emit[lamp, :3] = coat[lamp, :3] * 8
    for name, v in (('Col', col), ('Emit', emit)):
        me.attributes.new(name, 'FLOAT_COLOR', 'POINT').data.foreach_set('color', v.ravel())
    me.materials.append(mat)
    scene.collection.objects.link(bpy.data.objects.new(path.stem, me))
print('loaded', round(time.monotonic() - started, 1), flush=True)
for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
    try:
        scene.render.engine = engine
        break
    except TypeError: pass
e = scene.eevee
e.taa_render_samples = 24
for key, value in dict(use_shadows=True, use_raytracing=False, use_fast_gi=True, fast_gi_distance=3., shadow_pool_size='512').items():
    try: setattr(e, key, value)
    except Exception as error: print(key, error)
scene.render.resolution_x, scene.render.resolution_y = 1600, 900
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
world = scene.world = bpy.data.worlds.new('Orbit')
world.use_nodes = True
back = world.node_tree.nodes['Background'].inputs
back[0].default_value, back[1].default_value = (.05, .08, .14, 1), .7
sun = bpy.data.lights.new('Sun', 'SUN')
sun.energy, sun.angle = 5.5, .009
key = bpy.data.objects.new('Sun', sun)
scene.collection.objects.link(key)
data = bpy.data.cameras.new('Eye')
data.clip_start, data.clip_end = .05, 900.
eye = scene.camera = bpy.data.objects.new('Eye', data)
scene.collection.objects.link(eye)
target = root / 'test-results' / 'zhenhai' / 'look'
target.mkdir(parents=True, exist_ok=True)
vec = lambda p: Vector((p[0], -p[2], p[1]))
for name in shots:
    a, b, lens, light = layout.CAMERAS[name]
    eye.location = vec(a) * K
    eye.rotation_euler = (vec(b) - vec(a)).to_track_quat('-Z', 'Y').to_euler()
    data.lens = lens
    key.rotation_euler = vec(light).normalized().to_track_quat('Z', 'Y').to_euler()
    scene.render.filepath = str(target / (prefix + name + '.png'))
    bpy.ops.render.render(write_still=True)
    print('shot', name, round(time.monotonic() - started, 1), flush=True)
