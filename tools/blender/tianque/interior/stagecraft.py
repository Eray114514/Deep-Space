"""Blender side of the build. The mesh, lamp and render code is the Zhenhai
yard's (../../zhenhai/hangar/stage.py); this module gives it the finishes of
Tianque and adds the live displays."""
import math

import bpy
import numpy as np

import forge                      # puts the yard's folder on the path
import stage
from finish import SURFACE

stage.SURFACE.clear()
stage.SURFACE.update(SURFACE)
stage.EMITTERS.clear()
stage.EMITTERS.update({'lamp': forge.LAMP_GAIN, 'signal': 3.0})
stage.OVERLAY.clear()
stage.OVERLAY.add('print')

ATLAS = forge.HERE / 'screens-review.jpg'   # written by screens.mjs
_plain = stage._look
PHYSICAL = 0                    # radiance of a white lamp face while the probes render, 0 = as seen


def _look(fin, bake):
    if fin != 'screen' or bake:
        # the yard bakes emitters as near black diffusers
        mat = _plain('lamp' if fin == 'screen' else fin, bake)
        if fin == 'lamp' and not bake and PHYSICAL:
            _burn(mat)
        if fin != 'screen' and not bake and fin in ('shell', 'graphite', 'gloss', 'soft', 'alloy'):
            _breakup(mat, fin)
        return mat
    mat, tree = stage._nodes('Look screen')
    N, L = tree.nodes, tree.links
    out = N.new('ShaderNodeOutputMaterial')
    base = N.new('ShaderNodeAttribute')
    base.attribute_type = 'GEOMETRY'
    base.attribute_name = 'Base'
    glow = N.new('ShaderNodeEmission')
    if ATLAS.exists():
        part = N.new('ShaderNodeSeparateXYZ')
        L.new(base.outputs['Vector'], part.inputs[0])
        up = N.new('ShaderNodeMath'); up.operation = 'SUBTRACT'; up.inputs[0].default_value = 1
        L.new(part.outputs['Y'], up.inputs[1])
        uv = N.new('ShaderNodeCombineXYZ')
        L.new(part.outputs['X'], uv.inputs['X']); L.new(up.outputs[0], uv.inputs['Y'])
        tex = N.new('ShaderNodeTexImage')
        tex.image = bpy.data.images.load(str(ATLAS), check_existing=True)
        tex.interpolation = 'Cubic'
        L.new(uv.outputs[0], tex.inputs['Vector'])
        L.new(tex.outputs['Color'], glow.inputs['Color'])
    else:
        glow.inputs['Color'].default_value = (.02, .09, .14, 1)
    glow.inputs['Strength'].default_value = 1.6
    gloss = N.new('ShaderNodeBsdfGlossy')
    gloss.inputs['Roughness'].default_value = .08
    fresnel = N.new('ShaderNodeFresnel')
    add = N.new('ShaderNodeMixShader')
    L.new(fresnel.outputs[0], add.inputs[0])
    L.new(glow.outputs[0], add.inputs[1]); L.new(gloss.outputs[0], add.inputs[2])
    L.new(add.outputs[0], out.inputs['Surface'])
    return mat


def _burn(mat):
    """A white lamp at its real radiance, far above what the adapted eye calls
    white; the coloured guide lights stay dim. The whiter, the hotter."""
    N, L = mat.node_tree.nodes, mat.node_tree.links
    glow = next(n for n in N if n.type == 'EMISSION')
    base = next(n for n in N if n.type == 'ATTRIBUTE')
    part = N.new('ShaderNodeSeparateColor')
    L.new(base.outputs['Color'], part.inputs[0])
    low = N.new('ShaderNodeMath'); low.operation = 'MINIMUM'
    L.new(part.outputs[0], low.inputs[0]); L.new(part.outputs[2], low.inputs[1])
    hot = N.new('ShaderNodeMath'); hot.operation = 'POWER'; hot.inputs[1].default_value = 2.6
    L.new(low.outputs[0], hot.inputs[0])
    gain = N.new('ShaderNodeMath'); gain.operation = 'MULTIPLY_ADD'
    gain.inputs[1].default_value = PHYSICAL; gain.inputs[2].default_value = 5
    L.new(hot.outputs[0], gain.inputs[0])
    L.new(gain.outputs[0], glow.inputs['Strength'])


def _breakup(mat, fin):
    """Fine orange peel and handling marks, so review renders show what the
    detail maps do in the game."""
    tree = mat.node_tree
    N, L = tree.nodes, tree.links
    sh = next(n for n in N if n.type == 'BSDF_PRINCIPLED')
    rough = SURFACE[fin][0]
    big = N.new('ShaderNodeTexNoise')
    big.inputs['Scale'].default_value = 1.1
    big.inputs['Detail'].default_value = 8
    big.inputs['Roughness'].default_value = .66
    ramp = N.new('ShaderNodeMapRange')
    ramp.inputs['From Min'].default_value = .3; ramp.inputs['From Max'].default_value = .7
    ramp.inputs['To Min'].default_value = rough * .84; ramp.inputs['To Max'].default_value = min(1, rough * 1.2)
    L.new(big.outputs['Fac'], ramp.inputs['Value'])
    for link in list(sh.inputs['Roughness'].links):
        L.remove(link)
    L.new(ramp.outputs['Result'], sh.inputs['Roughness'])
    if fin in ('shell', 'graphite', 'soft'):
        grain = N.new('ShaderNodeTexNoise')
        grain.inputs['Scale'].default_value = 260 if fin != 'soft' else 700
        bump = N.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .08
        bump.inputs['Distance'].default_value = .0006
        geo = N.new('ShaderNodeNewGeometry')
        L.new(geo.outputs['Position'], grain.inputs['Vector']); L.new(geo.outputs['Position'], big.inputs['Vector'])
        L.new(grain.outputs['Fac'], bump.inputs['Height'])
        L.new(bump.outputs['Normal'], sh.inputs['Normal'])


stage._look = _look


def build_objects(kit, scene, note=print):
    objects = stage.build_objects(kit, scene, note)
    if kit.displays:
        pts = np.array([p for d in kit.displays for p in d['points']])
        ink = np.array([(u, v, d['gain'], 1) for d in kit.displays for u, v in d['uv']], np.float32)
        me = bpy.data.meshes.new('Screens')
        me.from_pydata(stage.to_blender(pts).tolist(), [], [tuple(range(i, i + 4)) for i in range(0, len(pts), 4)])
        layer = me.color_attributes.new(name='Base', type='FLOAT_COLOR', domain='CORNER')
        layer.data.foreach_set('color', ink.ravel())
        me.update()
        obj = bpy.data.objects.new('Screens', me)
        obj['finish'] = 'screen'
        obj['group'] = 'Screens'
        scene.collection.objects.link(obj)
        objects.append(obj)
        note('mesh Screens', len(kit.displays), 'displays')
    return objects


def camera_berth(eye, aim):
    """Gate frame to berth space."""
    f = lambda p: (-p[0], p[1] - 22, -184 - p[2])
    return f(eye), f(aim)
