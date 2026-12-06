"""Gather the FBX files of one Megascans plant into a single GLB of bare meshes.

  blender -b --factory-startup --python tools/blender/plant_fbx_to_glb.py -- <plant dir> <out.glb>

Every `*_Var<X>_LOD<n>.fbx` becomes one mesh named `Var<X>_LOD<n>`, in metres,
Y up, with positions, normals and one UV set. No materials and no images: the
maps are packed by tools/import-megascans-plant.mjs, which runs this script.
"""
import glob
import os
import re
import sys

import bpy

source, target = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
kept = []
for path in sorted(glob.glob(os.path.join(source, '*.fbx'))):
    match = re.search(r'_(Var[A-Z]+)_(LOD\d+)\.fbx$', os.path.basename(path))
    if not match:
        continue
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    meshes = [ob for ob in bpy.context.scene.objects if ob not in before and ob.type == 'MESH']
    for ob in set(bpy.context.scene.objects) - before - set(meshes):
        bpy.data.objects.remove(ob, do_unlink=True)
    if not meshes:
        continue
    bpy.ops.object.select_all(action='DESELECT')
    for ob in meshes:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    ob.name = ob.data.name = '%s_%s' % match.groups()
    ob.data.materials.clear()
    for attribute in list(ob.data.color_attributes):
        ob.data.color_attributes.remove(attribute)
    kept.append(ob)

bpy.ops.object.select_all(action='DESELECT')
for ob in kept:
    ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=target, export_format='GLB', use_selection=True, export_yup=True,
                          export_apply=True, export_materials='NONE', export_normals=True, export_texcoords=True,
                          export_tangents=False, export_animations=False, export_cameras=False, export_lights=False)
print('PLANT_GLB %s meshes %d' % (target, len(kept)))
