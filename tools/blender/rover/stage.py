"""Outdoor light and cameras for looking at the work."""
from form import *

SHOTS = {
    'hero': ((-7.2, -8.6, 2.5), (0, -.1, 1.15), 62, 1.7),
    'chase': ((-3.4, 9.2, 4.1), (0, .1, 1.35), 42, 1.7),
    'flank': ((-13, 0, 1.75), (0, 0, 1.28), 62, 2.1),
    'front': ((-1.1, -11.5, 1.6), (0, 0, 1.25), 85, 1.5),
    'tail': ((-5.2, 8.8, 2.6), (0, .6, 1.25), 62, 1.6),
    'walk': ((-4.1, -2.6, 1.68), (-.6, -.7, 1.30), 28, 1.6),
    'nose': ((-3.0, -5.4, 1.68), (-.5, -2.4, 1.18), 45, 1.6),
    'rear': ((-3.1, 5.4, 2.1), (-.4, 2.2, 1.35), 42, 1.6),
    'top': ((-4.5, 5.5, 7.5), (0, .3, 1.7), 60, 1.6),
    'wheel': ((-3.6, -3.4, 1.2), (-1.42, -2.2, .72), 55, 1.5),
    'under': ((-3.4, -4.4, .5), (-.6, -1.6, .75), 40, 1.6),
    'driver': ((-.477, -.640, 2.150), (-.30, -2.4, 1.72), 16, 1.6),
    'dash': ((-.30, -.55, 2.10), (-.15, -1.62, 1.55), 24, 1.6),
    'card': ((-.55, -.95, 1.95), (1.15, -.75, 1.45), 18, 1.6),
    'aft': ((.05, -1.45, 2.05), (-.1, -.2, 1.55), 15, 1.6),
    'ceiling': ((-.40, -.55, 1.75), (-.12, -1.25, 2.36), 15, 1.6),
    'step': ((-2.7, -1.2, 1.75), (-.3, -.85, 1.55), 24, 1.6),
    'lift': ((-11.5, -12.5, 2.2), (0, .5, 2.2), 52, 1.6),
    'lift rear': ((9.5, 12.0, 6.0), (0, .6, 2.3), 50, 1.6),
    'lift low': ((-5.2, -6.8, 1.6), (-.6, -.4, 3.2), 28, 1.6),
    'lift nose': ((-2.6, -6.6, 3.5), (0, -2.75, 3.6), 45, 1.6),
    'lift chin': ((-1.3, -5.6, 2.2), (0, -2.8, 3.2), 45, 1.6),
    'lift pod': ((-7.4, -6.6, 3.6), (-3.2, -2.5, 3.75), 60, 1.4),
    'lift top': ((-6.0, -7.5, 10.0), (0, .4, 3.2), 48, 1.5),
    'lift belly': ((-1.6, -4.6, .9), (.2, .2, 3.2), 24, 1.6),
    'tread': ((-2.9, 1.0, 1.25), (-1.45, .85, .62), 60, 1.4),
}


def shoot(views, out, samples, width):
    SC.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'OPTIX'
    prefs.refresh_devices()
    for d in prefs.devices:
        d.use = d.type == 'OPTIX'
    SC.cycles.device = 'GPU'
    SC.cycles.samples = samples
    SC.cycles.use_denoising = True
    SC.cycles.denoiser = 'OPTIX'
    SC.cycles.max_bounces = 6
    SC.render.image_settings.file_format = 'JPEG'
    SC.render.image_settings.quality = 90
    SC.view_settings.view_transform = 'AgX'
    SC.view_settings.look = 'AgX - Medium High Contrast'
    SC.view_settings.exposure = .1
    w = bpy.data.worlds.new('sky')
    SC.world = w
    w.use_nodes = True
    nt = w.node_tree
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sun_elevation = rad(34)
    sky.sun_rotation = rad(222)
    sky.sun_intensity = .35
    nt.links.new(sky.outputs[0], nt.nodes['Background'].inputs[0])
    nt.nodes['Background'].inputs[1].default_value = .16
    mat('ground', '7a6a55', 0, .95, wear=.7, bump=.4)
    n = 60
    vs = [(x*.9, y*.9, .018*sin(x*1.7+y*.6)*cos(y*1.3)+(max(0, hypot(x*.9, y*.9)-14)*.05)) for y in range(-n, n+1) for x in range(-n, n+1)]
    w_ = 2*n+1
    mesh('Ground', vs, [(j*w_+i, j*w_+i+1, (j+1)*w_+i+1, (j+1)*w_+i) for j in range(2*n) for i in range(2*n)], 'ground', sm=True, fix=False)
    cam = bpy.data.cameras.new('cam')
    cam.clip_start = .02
    ob = bpy.data.objects.new('cam', cam)
    SC.collection.objects.link(ob)
    SC.camera = ob
    doors = [o for o in SC.objects if o.name.startswith('door ')]
    for v in views:
        for o in doors:
            o.hide_render = v in ('step', 'aft') and (o.scale.x < 0 or ' R' in o.name)
        pos, at, lens, aspect = SHOTS[v]
        ob.location = pos
        ob.rotation_euler = (V(at)-V(pos)).to_track_quat('-Z', 'Y').to_euler()
        cam.lens = lens
        SC.render.resolution_x, SC.render.resolution_y = width, round(width/aspect)
        SC.render.filepath = str(out/(v+'.jpg'))
        bpy.ops.render.render(write_still=True)


from math import hypot
