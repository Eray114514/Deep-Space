"""What the model itself looks like, through Cycles on the processor: no bake, no package, no
graphics card, so that it can run beside somebody's game.

  nice blender -b -t 6 --python-exit-code 1 -P tools/blender/tianque/habitat/look.py -- out.png
      [--view glass|down|up|pipes|door|close] [--parts shaft,car] [--kind ShaftShut] [--size 960x600] [--samples 48]
      [--backs]    red where one sees the back of a face: the bake leaves those black

The eye stands in the car at rest, and the trunk goes on above and below as in the game.
"""
import math
import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
ARGS = sys.argv[sys.argv.index('--') + 1:]
FOOT, L = -1.8, 6.0                        # of the length behind the car at rest (src/station/habitat/ride.js)
# (u, y, w) of the eye, what it looks at, degrees upright
VIEWS = {
    'glass': ((.12, 1.66, -1.10), (-.1, 1.45, -9.0), 62), 'down': ((.3, 1.66, -2.20), (-.9, -6.0, -8.2), 66), 'up': ((-.2, 1.5, -2.10), (.4, 8.0, -9.0), 62),
    'pipes': ((.3, 1.66, -2.3), (2.3, 1.5, -11.0), 26), 'door': ((0, 1.66, -2.3), (-1.3, .1, -11.5), 30), 'close': ((0, 1.66, -2.35), (1.25, 2.6, -4.4), 50),
}


def option(name, default=None):
    return ARGS[ARGS.index(name) + 1] if name in ARGS else default


def weather(mat):
    """Stand-in for the game's shader: paint is uneven, its gloss more so."""
    tree = mat.node_tree
    sh = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if mat.name.startswith('Look') else None
    if not sh:
        return
    N, K = tree.nodes, tree.links
    co = N.new('ShaderNodeTexCoord')
    def noise(scale, stretch=1.0):
        m, t = N.new('ShaderNodeMapping'), N.new('ShaderNodeTexNoise')
        m.inputs['Scale'].default_value = (scale, scale, scale * stretch)
        t.inputs['Detail'].default_value = 6
        K.new(co.outputs['Object'], m.inputs[0]); K.new(m.outputs[0], t.inputs['Vector'])
        return t.outputs[0]
    def span(value, lo, hi):
        r = N.new('ShaderNodeMapRange'); K.new(value, r.inputs[0])
        r.inputs[1].default_value, r.inputs[2].default_value, r.inputs[3].default_value, r.inputs[4].default_value = .32, .68, lo, hi
        return r.outputs[0]
    rough = sh.inputs['Roughness'].default_value
    K.new(span(noise(3.1), max(.1, rough - .09), min(1, rough + .11)), sh.inputs['Roughness'])
    tint = N.new('ShaderNodeVectorMath'); tint.operation = 'SCALE'
    K.new(sh.inputs['Base Color'].links[0].from_socket, tint.inputs[0]); K.new(span(noise(1.3, .30), .90, 1.09), tint.inputs['Scale']); K.new(tint.outputs[0], sh.inputs['Base Color'])
    bump = N.new('ShaderNodeBump'); cloth = 'lagging' in mat.name
    bump.inputs['Strength'].default_value, bump.inputs['Distance'].default_value = (.30, .006) if cloth else (.05, .003)
    K.new(noise(16 if cloth else 24), bump.inputs['Height']); K.new(bump.outputs[0], sh.inputs['Normal'])


def backs(mat):
    tree = mat.node_tree
    out = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    if not out.inputs['Surface'].links or 'glass' in mat.name:
        return
    front = out.inputs['Surface'].links[0].from_socket
    geo, mix, red = tree.nodes.new('ShaderNodeNewGeometry'), tree.nodes.new('ShaderNodeMixShader'), tree.nodes.new('ShaderNodeEmission')
    red.inputs['Color'].default_value, red.inputs['Strength'].default_value = (1, 0, 0, 1), 3
    tree.links.new(geo.outputs['Backfacing'], mix.inputs[0]); tree.links.new(front, mix.inputs[1]); tree.links.new(red.outputs[0], mix.inputs[2]); tree.links.new(mix.outputs[0], out.inputs['Surface'])


def main():
    import importlib
    import bench
    from joinery import Joiner
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    k = Joiner()
    for name in option('--parts', 'shaft,car').split(','):
        importlib.import_module(name).build(k)
    objects = bench.build(k, scene)
    for name, obj in objects.items():
        print('LOOK', name, sum(len(p.vertices) - 2 for p in obj.data.polygons), 'triangles')
    groups = bench.lamps(k, scene)
    bench.dress(objects, False, 9.0)
    for m in bpy.data.materials:
        weather(m)
        if '--backs' in ARGS and m.use_nodes:
            backs(m)
    bench.sky(scene, 0)
    for key, lamps in groups.items():
        for lamp in lamps:
            lamp.hide_render = key not in ('Shaft.ring', 'Car.lamp', 'Shaft.ring@' + option('--kind', 'ShaftShut'))
            if key.startswith('Shaft'):
                lamp.location.z += FOOT
    kind = option('--kind', 'ShaftShut')
    for name, obj in list(objects.items()):
        base = name[:-5] if name.endswith('Glass') else name
        if base.startswith('Shaft'):
            obj.hide_render = base != kind
            obj.location.z += FOOT
            if base == kind:
                for j in (-3, -2, -1, 1, 2):
                    twin = bpy.data.objects.new('%s %d' % (name, j), obj.data)
                    twin.location = (0, 0, FOOT + j * L)
                    scene.collection.objects.link(twin)
    scene.render.engine = 'CYCLES'
    c = scene.cycles
    c.device, c.samples, c.use_denoising, c.denoiser = 'CPU', int(option('--samples', 48)), True, 'OPENIMAGEDENOISE'
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transparent_max_bounces, c.sample_clamp_indirect = 6, 3, 3, 8, 4
    c.use_adaptive_sampling, c.adaptive_threshold, c.use_light_tree = True, .03, True
    r = scene.render
    r.resolution_x, r.resolution_y = (int(v) for v in option('--size', '960x600').split('x'))
    r.threads_mode = 'AUTO' if '-t' not in sys.argv else r.threads_mode
    scene.view_settings.view_transform, scene.view_settings.exposure = 'AgX', float(option('--exposure', 0.6))
    data = bpy.data.cameras.new('Eye')
    data.clip_start, data.sensor_fit = .03, 'VERTICAL'
    cam = bpy.data.objects.new('Eye', data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    for view in option('--view', 'glass').split(','):
        at, to, degrees = VIEWS[view]
        cam.location = bench.B((at[0], at[1], -at[2]))
        cam.rotation_euler = (bench.B((to[0], to[1], -to[2])) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        data.angle_y = math.radians(degrees)
        r.filepath = str(Path(ARGS[0]).resolve()).replace('.png', '-%s.png' % view)
        bpy.ops.render.render(write_still=True)


main()
