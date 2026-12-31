"""Quick clay-and-colour pictures of named parts, on the processor.

blender -b --python look.py -- <out.png> <module[,module]> <view[,view]> [size] [only]
"""
import sys, os, time, math, hashlib, pickle, importlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Vector
import field, palette, make

out, modules, views, *rest = sys.argv[sys.argv.index('--') + 1:]
size = int(rest[0]) if rest else 700
only = rest[1].split(',') if len(rest) > 1 else None
VIEWS = {
    'front': (0, 0), 'q': (.62, .08), 'side': (math.pi / 2, .0), 'back': (math.pi, .1), 'bq': (2.4, .15), 'top': (.5, .9), 'low': (.5, -.35),
}
AIM = {'helmet': ((0, 1.715, 0), 1.0, 22), 'bust': ((0, 1.56, 0), 1.35, 30), 'torso': ((0, 1.30, 0), 2.2, 24), 'all': ((0, .93, 0), 5.2, 23),
       'shoulder': ((.24, 1.485, 0), .80, 24), 'arm': ((.40, 1.27, 0), 1.6, 24), 'leg': ((.1, .5, 0), 2.6, 26), 'boot': ((.1, .12, -.05), 1.1, 24), 'pack': ((0, 1.35, .1), 2.0, 24), 'hips': ((0, .98, 0), 1.7, 24), 'thigh': ((0, .70, 0), 1.9, 22)}

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
mats = []
for name, c, rough, metal in palette.MATERIALS:
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*c, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if name == 'lamp':
        b.inputs['Emission Color'].default_value = (.8, .92, 1, 1)
        b.inputs['Emission Strength'].default_value = 2.5
    mats.append(m)

total = 0
for name in modules.split(','):
    for key, p in make.parts(name, only):
        me = bpy.data.meshes.new(key)
        v = p['v']
        me.from_pydata(np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1).tolist(), [], p['f'].tolist())
        n = p['n']
        me.shade_smooth()
        me.normals_split_custom_set_from_vertices(np.stack([n[:, 0], -n[:, 2], n[:, 1]], 1).tolist())
        me.materials.append(mats[palette.INDEX[p['material']]])
        ob = bpy.data.objects.new(key, me)
        scene.collection.objects.link(ob)
        total += len(p['f'])
print('triangles', total)

world = bpy.data.worlds.new('w')
scene.world = world
world.use_nodes = True
nt = world.node_tree
bg = nt.nodes['Background']
co, sep, cr = nt.nodes.new('ShaderNodeTexCoord'), nt.nodes.new('ShaderNodeSeparateXYZ'), nt.nodes.new('ShaderNodeValToRGB')
nt.links.new(co.outputs['Generated'], sep.inputs[0])
mr = nt.nodes.new('ShaderNodeMapRange')
mr.inputs[1].default_value, mr.inputs[2].default_value = -1, 1
nt.links.new(sep.outputs[2], mr.inputs[0])
nt.links.new(mr.outputs[0], cr.inputs[0])
nt.links.new(cr.outputs[0], bg.inputs[0])
e = cr.color_ramp.elements
e[0].position, e[0].color = .47, (.16, .145, .12, 1)
e[1].position, e[1].color = .98, (.22, .36, .62, 1)
x = e.new(.505); x.color = (.62, .68, .74, 1)
x = e.new(.49); x.color = (.09, .10, .07, 1)
bg.inputs[1].default_value = .9
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy, sun.data.angle = 3.2, .02
sun.data.color = (1, .94, .85)
sun.rotation_euler = Vector((.62, -.60, -.62) if os.environ.get('SUN') == 'front' else (.55, .62, -.62)).to_track_quat('-Z', 'Y').to_euler()
scene.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
scene.camera = cam
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 40
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.render.resolution_x = scene.render.resolution_y = size
scene.view_settings.view_transform = 'AgX'
scene.view_settings.exposure = .1
tiles = []
for view in views.split(','):
    aim, _, turn = view.partition(':')
    tall = aim in ('all', 'leg')
    scene.render.resolution_x = int(size * (.5 if tall else 1))
    (cx, cy, cz), dist, fov = AIM[aim]
    a, r = VIEWS[turn or 'q']
    c = Vector((cx, -cz, cy))
    # the sheet reads like the lab's: side views show the wearer's left
    cam.location = c + dist * Vector((-math.sin(a) * math.cos(r), math.cos(a) * math.cos(r), math.sin(r)))
    cam.rotation_euler = (c - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.angle = math.radians(fov)
    scene.render.filepath = os.path.splitext(out)[0] + f'-{len(tiles)}.png'
    t = time.time()
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(scene.render.filepath)
    w, h = im.size
    px = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(px)
    tiles.append(px.reshape(h, w, 4))
    os.remove(scene.render.filepath)
sheet = np.concatenate(tiles, 1)
im = bpy.data.images.new('sheet', sheet.shape[1], sheet.shape[0])
im.pixels.foreach_set(sheet.ravel())
im.filepath_raw = out
im.file_format = 'PNG'
im.save()
