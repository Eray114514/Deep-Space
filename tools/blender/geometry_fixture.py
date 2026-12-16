"""Headless fixture for geometrypagetest.js, never included in the game."""
import math
from pathlib import Path
import sys
import bpy

target = Path(sys.argv[sys.argv.index('--') + 1]).resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
# An open flange with smooth edges, a hard milled mounting lug, and a
# separate pivot. All 120 modules share three meshes, even at mixed scales.
bpy.ops.mesh.primitive_torus_add(major_segments=256, minor_segments=64, major_radius=2.1, minor_radius=.26)
ring = bpy.context.object
ring.name = 'Bearing'
ring.data.name = 'Casting'
bpy.ops.object.shade_smooth()
metal = bpy.data.materials.new(name='Satin')
metal.diffuse_color = (.19,.24,.31,1)
metal.metallic = .7
metal.roughness = .33
ring.data.materials.append(metal)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0,2.4,0))
lug = bpy.context.object
lug.name = 'Bracket'
lug.scale = (1.3,.46,.88)
lug.parent = ring
bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=.16, depth=1.1, location=(0,2.4,0))
pin = bpy.context.object
pin.name = 'LockPin'
pin.parent = ring
pin['virtualGeometry'] = False
for i in range(120):
    inst = ring if i == 0 else ring.copy()
    if i:
        bpy.context.scene.collection.objects.link(inst)
        for obj in [lug,pin]:
            child = obj.copy()
            bpy.context.scene.collection.objects.link(child)
            child.parent = inst
    inst.location = ((i%12-5.5)*7.5, (i//12-4.5)*8, 0)
    inst.rotation_euler = (math.pi*.37, 0, (i%5)*.11)
    inst.scale = (1,1,.75+(i%3)*.25)
target.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(target), export_format='GLB', export_extras=True,
                          export_tangents=True, export_animations=False)
