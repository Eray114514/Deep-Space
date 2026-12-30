"""One build for both halves of A01: model the parts of a room, light them,
render review stills, bake. A Room says what differs."""
import importlib
import sys
import time
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]

import forge
import stage
import stagecraft

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


class Room:
    """name      also the name of the asset and of its probe file
    folder    where its parts are; `parts` in the order of the scene list
    views     name -> (part, eye, aim, lens) in the frame `berth` converts
    coarse    longest edge before the first bake, by finish; per group in `coarse_in`
    adapt     finish: (shortest edge, rounds, relative step that triggers a
              split, triangle ceiling); per group in `adapt_in`
    probes    [(name, eye)] in berth space, stacked in one file
    white     radiance of a white lamp face while the probes render
    chunk     (group, finish) -> name of the mesh in the asset
    """
    occlusion = .9
    coarse_in = adapt_in = {}
    draft = 1.8
    kit = forge.Forge
    berth = staticmethod(stagecraft.camera_berth)

    def __init__(self, name, folder, parts, **rest):
        self.name, self.folder, self.parts = name, Path(folder), parts
        self.__dict__.update(rest)

    def surroundings(self, scene):
        """What lies beyond the modelled part. Returns the lamps in it."""
        return []


def option(name, default=None):
    if name not in ARGS:
        return default
    i = ARGS.index(name)
    return ARGS[i + 1] if i + 1 < len(ARGS) and not ARGS[i + 1].startswith('--') else ''


def main(room):
    t0 = time.monotonic()

    def note(*args):
        print('A01 %6.1fs' % (time.monotonic() - t0), *args, flush=True)
    target = ROOT / 'test-results' / 'tianque' / room.name
    out = target / (option('--out') or '')
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    names = [p for p in (option('--parts') or ','.join(room.parts)).split(',') if p]
    k = room.kit()
    for name in names:
        before = sum(len(b.faces) for b in k.batches.values())
        importlib.import_module(name).build(k)
        note('part', name, sum(len(b.faces) for b in k.batches.values()) - before, 'polygons')
    objects = stagecraft.build_objects(k, scene, lambda *a: None)
    lamps = stage.make_lights(k, scene)
    note('modelled', sum(len(o.data.polygons) for o in objects), 'polygons,', len(k.lights), 'lamps')

    if option('--shots') is not None:
        wanted = [s for s in option('--shots').split(',') if s]
        shots = [(name, *room.berth(eye, aim), lens) for name, (part, eye, aim, lens) in room.views.items()
                 if name in wanted or part in wanted or (not wanted and part in names)]
        stage.assign(objects, bake=False)
        stage.enable(lamps, 'main')
        width = int(option('--size') or 1280)
        stage.render_shots(scene, shots, out, width=width, height=width * 9 // 16, samples=int(option('--samples') or 64),
                           exposure=float(option('--exposure') or 0))
        note('shots in', out)

    if option('--bake') is not None or option('--probe') is not None:
        import light
        light.run(scene, objects, lamps, k, room, target, option('--draft') is not None, option('--bake') is not None, note)
    if option('--save') is not None:
        stage.assign(objects, bake=False)
        bpy.ops.wm.save_as_mainfile(filepath=str(target / (room.name + '.blend')), compress=True)
    note('done')
