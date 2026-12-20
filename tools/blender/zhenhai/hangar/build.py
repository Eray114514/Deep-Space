"""Build berth D04 of the Zhenhai dockyard: model, light, bake and export.

  blender -b -t 10 --python-exit-code 1 -P tools/blender/zhenhai/hangar/build.py -- [options]

  --shots a,b    render Cycles review stills (all when no names are given)
  --bake         refine, bake vertex lighting, write the GLB and the probe
  --draft        quick bake settings for checking the pipeline
  --probe        render only the reflection probe
  --save         keep the .blend next to the review stills

Requires Blender 5.3 with an OptiX device, Node on PATH and the repository's
npm dependencies. See README.md.
"""
import sys
import time
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(1, str(HERE.parent))  # shared pressure lock profiles
ROOT = HERE.parents[3]
OUT = ROOT / 'test-results' / 'zhenhai' / 'hangar'
ASSETS = ROOT / 'assets' / 'zhenhai'
OUT.mkdir(parents=True, exist_ok=True)
ASSETS.mkdir(parents=True, exist_ok=True)

import kit as kit_module
import stage
import shell
import portal
import aft
import fitout
import crane
import bays
import apron
import walk

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def option(name):
    if name not in ARGS:
        return None
    i = ARGS.index(name)
    return ARGS[i + 1] if i + 1 < len(ARGS) and not ARGS[i + 1].startswith('--') else ''


t0 = time.monotonic()


def note(*args):
    print('D04 %7.1fs' % (time.monotonic() - t0), *args, flush=True)


SHOTS = [
    # name, eye, aim, lens, door open
    ('gate', (5.0, -11.5, 3.0), (0.0, -7.0, -104.0), 15, True),
    ('pad', (-21.0, -14.3, -58.0), (4.0, -8.0, -112.0), 22, False),
    ('outlook', (3.0, -14.3, -196.0), (0.0, -3.0, 0.0), 19, True),
    ('closed', (-6.0, -14.3, -150.0), (0.0, -2.0, 0.0), 22, False),
    ('store', (47.0, -14.3, -92.0), (78.0, -12.0, -112.0), 22, False),
    ('fuel', (-45.0, -14.3, -118.0), (-78.0, -12.5, -100.0), 22, False),
    ('control', (14.0, -14.3, -172.0), (-2.0, 2.0, -214.0), 24, False),
    ('threshold', (-33.0, -14.3, -17.0), (-52.0, -8.0, -2.0), 20, False),
    ('gallery', (60.2, -8.9, -46.0), (20.0, -12.0, -150.0), 20, False),
    ('roof', (-30.0, 12.0, -190.0), (20.0, 24.0, -60.0), 22, False),
    ('walk-pad', (9.0, -14.3, -76.0), (-6.0, -15.6, -96.0), 26, False),
    ('walk-wall', (55.0, -14.3, -30.0), (61.5, -13.5, -52.0), 26, False),
    ('walk-stair', (52.0, -14.3, -24.0), (59.5, -11.0, -36.0), 26, False),
    ('walk-cargo', (-9.0, -14.3, -196.0), (4.0, -11.0, -214.0), 24, False),
    ('crane', (20.0, -6.0, -120.0), (-30.0, 16.0, -160.0), 24, False),
    ('high', (54.0, 14.0, -12.0), (-20.0, -14.0, -140.0), 18, False),
]


def model():
    k = kit_module.Kit()
    shell.build(k)
    portal.build(k)
    aft.build(k)
    fitout.build(k)
    crane.build(k)
    bays.build(k)
    apron.build(k)
    return k


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    k = model()
    faces = sum(len(b.faces) for b in k.batches.values())
    note('modelled', faces, 'polygons,', len(k.lights), 'lamps')
    plan = walk.export(k, ASSETS / 'hangar-walk.json')
    note('walk plan', len(plan['zones']), 'zones,', len(plan['blocks']), 'blocks')
    objects = stage.build_objects(k, scene, note)
    lamps = stage.make_lights(k, scene)
    note('lamp groups', {key: len(v) for key, v in lamps.items()})
    doors = {o['group']: o for o in objects if o['group'].startswith('Door')}

    if option('--shots') is not None:
        import mathutils
        names = [n for n in option('--shots').split(',') if n]
        stage.assign(objects, bake=False)
        stage.enable(lamps, 'main')
        for opened in (False, True):
            group = [s for s in SHOTS if s[4] == opened and (not names or s[0] in names)]
            if not group:
                continue
            for o in objects:
                if o['group'] == 'DoorUpper':
                    o.location.z = 16.3 if opened else 0
                if o['group'] == 'DoorLower':
                    o.location.z = -16.3 if opened else 0
            stage.sky(scene, lamps, opened)
            stage.render_shots(scene, [s[:4] for s in group], OUT, samples=int(option('--samples') or 128),
                               exposure=float(option('--exposure') or 0.0))
        for o in objects:
            if o['group'].startswith('Door'):
                o.location.z = 0
        note('shots done')

    if option('--bake') is not None or option('--probe') is not None:
        import bake
        import probe
        draft = option('--draft') is not None
        if option('--bake') is not None:
            bake.run(scene, objects, lamps, k, ASSETS, OUT, draft, note)
        stage.assign(objects, bake=False)
        stage.enable(lamps, 'main')
        stage.sky(scene, lamps, False)
        probe.render(scene, ASSETS, OUT, draft, note)

    if option('--save') is not None:
        stage.assign(objects, bake=False)
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'D04.blend'), compress=True)
    note('done')


main()
