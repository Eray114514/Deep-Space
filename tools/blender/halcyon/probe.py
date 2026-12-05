"""Reflection probes: one equirectangular HDR panorama per interior zone,
rendered from the modelled lamps, so what a console or a deck plate reflects
is the room it is actually in.

The camera looks along game +X with +Y up, which is the orientation three.js
expects of an equirectangular map (u = 0.5 at +X, increasing toward +Z).
"""
import math
import bpy
from mathutils import Vector

from .common import G

ZONES = {
    'cockpit': (0.0, 1.35, -7.9),
    'cabin': (0.0, 1.35, -0.8),
}


def mirror_to_three(path):
    """Cycles lays an equirectangular panorama out with longitude running to
    the camera's left; three.js (equirectUv) runs it to the right. Flip the
    columns so +Z in the game samples what the camera saw at +Z, otherwise
    every reflection shows the opposite side of the room."""
    import numpy as np
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    # u -> 1 - u: mirrors about the image centre (+X) and its seam (-X).
    px = np.ascontiguousarray(px[:, ::-1, :])
    img.pixels.foreach_set(px.ravel())
    img.file_format = 'HDR'
    img.filepath_raw = path
    img.save()
    bpy.data.images.remove(img)


def render(scene, out_dir, width=2048, samples=96, zones=None):
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    if scene.world is None:
        scene.world = bpy.data.worlds.new('probe')
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.0
    data = bpy.data.cameras.new('probe')
    data.type = 'PANO'
    data.panorama_type = 'EQUIRECTANGULAR'
    data.clip_start = 0.02
    cam = bpy.data.objects.new('probe', data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    # Look along game +X with the camera's own Y axis up. (Asking for 'Z' as the
    # up axis, which is the tracking axis, rolled the panorama a quarter turn
    # about X: every reflection showed the ceiling where a side wall belongs.)
    cam.rotation_euler = G(1, 0, 0).to_track_quat('-Z', 'Y').to_euler()
    scene.render.resolution_x, scene.render.resolution_y = width, width // 2
    scene.render.image_settings.file_format = 'HDR'
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    for name, eye in ZONES.items():
        if zones is not None and name not in zones:
            continue
        cam.location = G(*eye)
        path = '%s/probe-%s.hdr' % (out_dir, name)
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        mirror_to_three(path)
        print('  probe', name)
    bpy.data.objects.remove(cam)
