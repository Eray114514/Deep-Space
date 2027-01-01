"""Build the rebuilt interior of Tianque A01: the pressure gate, the walls
beside it, the dispatch desk and the lit stores.

  blender -b -t 8 --python-exit-code 1 -P tools/blender/tianque/interior/build.py -- [options]

  --parts a,b    model only these parts (default: all, see PARTS)
  --shots a,b    Cycles review stills to test-results/tianque/interior (all
                 shots of the named parts when no names are given)
  --samples n    default 64
  --size w       width of the stills, default 1280
  --out dir      sub folder for the stills
  --bake         bake the light and write the packages
  --draft        quick bake
  --probe        only the reflection probes
  --save         keep a .blend

Requires Blender 5.3 with an OptiX device, Node and the npm dependencies.
"""
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import workshop
import stage
from views import VIEWS

# the gate is seen from arm's length
COARSE = {'shell': .55, 'deck': .5, 'graphite': .7, 'soft': .4, 'print': .8, 'tread': .4, 'alloy': 1.2, 'steel': 1.2, 'seal': 1.2, 'gloss': 1.5, 'grille': 1.2}
ADAPT = {'shell': (.10, 3, .16, 150000), 'deck': (.14, 3, .16, 90000), 'graphite': (.16, 2, .24, 190000), 'soft': (.08, 1, .2, 60000)}
STORES = {'shell': 1.1, 'graphite': 1.8}
STORES_ADAPT = {'shell': (.35, 2, .3, 110000), 'graphite': (.5, 1, .35, 150000)}


class Gate(workshop.Room):
    def surroundings(self, scene):
        """The flight deck beyond the lining: a soft source for the bake and a
        card for the reflections, which else would end in a black hole."""
        data = bpy.data.lights.new('Flight deck', 'AREA')
        data.shape = 'RECTANGLE'
        data.size, data.size_y = 9.0, 6.6
        data.energy = 210
        data.color = (.90, .96, 1.0)
        lamp = bpy.data.objects.new('Flight deck', data)
        lamp.location = stage.G((0, -18.4, -178.6))
        lamp.rotation_euler = stage.G((0, 0, -1)).to_track_quat('-Z', 'Y').to_euler()
        lamp.visible_camera = lamp.visible_glossy = False
        scene.collection.objects.link(lamp)
        z = -178.3
        rows = [(-22, .16), (-19, .34), (-15.5, .62), (-11, .30), (-4, .10)]
        pts, faces, tone = [], [], []
        for (y0, a), (y1, b) in zip(rows, rows[1:]):
            n = len(pts)
            pts += [(-16, y0, z), (16, y0, z), (16, y1, z), (-16, y1, z)]
            faces.append((n, n + 1, n + 2, n + 3))
            tone += [a, a, b, b]
        me = bpy.data.meshes.new('Backdrop')
        me.from_pydata(stage.to_blender(np.array(pts)).tolist(), [], faces)
        layer = me.color_attributes.new(name='Base', type='FLOAT_COLOR', domain='CORNER')
        layer.data.foreach_set('color', np.array([(t * .92, t * .97, t, 1) for t in tone], np.float32).ravel())
        mat = bpy.data.materials.new('Backdrop')
        mat.use_nodes = True
        tree = mat.node_tree
        tree.nodes.clear()
        out = tree.nodes.new('ShaderNodeOutputMaterial')
        glow = tree.nodes.new('ShaderNodeEmission')
        base = tree.nodes.new('ShaderNodeAttribute')
        base.attribute_name = 'Base'
        tree.links.new(base.outputs['Color'], glow.inputs['Color'])
        glow.inputs['Strength'].default_value = 1.6
        tree.links.new(glow.outputs[0], out.inputs['Surface'])
        me.materials.append(mat)
        card = bpy.data.objects.new('Backdrop', me)
        card.visible_diffuse = False
        scene.collection.objects.link(card)
        return lamp, card


workshop.main(Gate('interior', HERE, ['racks', 'ceiling', 'freight', 'rear', 'stands', 'floor', 'passage', 'gate', 'walls', 'lock', 'dispatch', 'lift'], views=VIEWS,
                   coarse=COARSE, adapt=ADAPT, coarse_in={'Stores': STORES}, adapt_in={'Stores': STORES_ADAPT},
                   # Keep the eye points, and the boxes they are projected on, in step with tianque-hall.js.
                   probes=[('stores', (0, -19.6, -203.0)), ('gate', (0, -19.9, -183.6))], white=420.0,
                   chunk=lambda group, fin: 'Glass' if fin == 'glass' else group if group.startswith('Lift') else 'Stores' if group == 'Stores' else 'Gate'))
