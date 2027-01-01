"""Build the hero's cabin, the corridor outside it, the lift car and its shaft.

  blender -b -t 8 --python-exit-code 1 -P tools/blender/tianque/habitat/build.py -- [options]

  --parts a,b    model only these modules (default: all of PARTS)
  --only a,b     bake only these nodes; the rest keep no light
  --draft        few samples, no splitting: to look at in the lab
  --noprobe      keep the reflection probes of the last run
  --probes a,b   take only these again; the rest stay as the last run left them
  --cpu          bake on the processor: slower, and somebody can go on playing. The lift
                 alone (--parts car,shaft --probes shaft) takes some minutes that way
  --cloth        run the cloth solver again (drape.py keeps its results)
  --out folder   leave the result there and not in test-results/habitat1/build

then  node tools/blender/tianque/habitat/pack.mjs
"""
import importlib
import json
import sys
import time
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(HERE))
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PARTS = ['cabin', 'berth', 'desk', 'keeps', 'hall', 'lobby', 'landing', 'car', 'shaft']


def option(name, default=None):
    return ARGS[ARGS.index(name) + 1] if name in ARGS else default


def main():
    t0 = time.monotonic()

    def note(*a):
        print('HAB %6.1fs' % (time.monotonic() - t0), *a, flush=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    import bench
    import habplan as plan
    from joinery import Joiner
    out = ROOT / (option('--out') or 'test-results/habitat1/build')
    out.mkdir(parents=True, exist_ok=True)
    k = Joiner()
    names = [p for p in (option('--parts') or ','.join(PARTS)).split(',') if (HERE / (p + '.py')).exists()]
    for name in names:
        before = {g: sum(len(c) for c in p.counts) for g, p in k.parts.items()}
        importlib.import_module(name).build(k)
        note('part', name, {g: sum(len(c) for c in p.counts) - before.get(g, 0) for g, p in k.parts.items() if sum(len(c) for c in p.counts) != before.get(g, 0)})
    objects = bench.build(k, scene)
    groups = bench.lamps(k, scene)
    draft, bench.CPU = '--draft' in ARGS, '--cpu' in ARGS
    only = option('--only')
    ceilings = dict(Cabin=415000, Hall=490000, Outside=20000, Car=90000, ShaftShut=56000, ShaftDoor=62000, ShaftOpen=36000)
    result = bench.bake(scene, objects, groups, note, draft, only.split(',') if only else None, ceilings)
    kept = out / 'habitat-probe.json'
    meta = json.loads(kept.read_text()) if '--noprobe' in ARGS and kept.exists() else bench.probes(scene, objects, groups, out, note, draft, option('--probes') and option('--probes').split(','))
    table = {n: dict(v, pivot=[v['pivot'][0], v['pivot'][1], -v['pivot'][2]], **({'slide': [v['slide'][0], v['slide'][1], -v['slide'][2]]} if 'slide' in v else {}),
                     **({'turn': [list(v['turn'][0]), v['turn'][1]]} if 'turn' in v else {})) for n, v in plan.moves().items()}
    points = {n: dict(at=[p['at'][0], p['at'][1], -p['at'][2]], look=[p['look'][0], p['look'][1], -p['look'][2]]) for n, p in plan.anchors().items()}
    points.update(k.anchors)
    flat = lambda r: [r[0], -r[3], r[2], -r[1]]                 # to x0, z0, x1, z1
    shared = dict(groups=plan.GROUPS, sheet=bench.SHEET_STEP)
    room = [n for n in objects if not n.startswith(('Car', 'Shaft'))]
    if any(n in ('Cabin', 'Hall') for n in room):
        bench.package(out / 'habitat.raw.glb', [n for n in objects if n in room], objects, result, dict(
            shared, moves={n: v for n, v in table.items() if n in objects and n in room}, anchors={n: p for n, p in points.items() if not n.startswith('car.')},
            walk={n: [flat(r) for r in rs] for n, rs in plan.WALK.items() if n != 'car'}, bent=dict(at=[plan.RIGHT[1], plan.LEFT[0]], degrees=plan.BEND, **plan.WALK_BENT),
            blocks={n: flat(r) for n, r in plan.BLOCKS.items() if r[2] > r[0]}, window=dict(cabin=[*plan.WINDOW, plan.WINDOW_R], look=[*plan.LOOK, plan.LOOK_R], wall=[plan.OUTER, plan.WALL_T], gap=plan.SHADE_GAP),
            rests=k.rests, sky=dict(planet=plan.PLANET, sun=plan.SUN), probe=meta), note)
    bench.package(out / 'lift.raw.glb', [n for n in objects if n not in room], objects, result, dict(
        shared, moves={n: v for n, v in table.items() if n in objects and n not in room}, anchors={n: p for n, p in points.items() if n.startswith('car.')},
        walk={'car': [flat(r) for r in plan.WALK['car']]}, module=plan.MODULE, probe=meta), note)
    note('done')


main()
