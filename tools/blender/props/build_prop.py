"""Build one HALCYON VII small prop: raw GLB, optional Cycles studio shots.

    blender -b --factory-startup --python tools/blender/props/build_prop.py -- \
        --prop <name> --out <absolute raw .glb> [--shots <dir>] [--samples 128]

The prop module is tools/blender/props/<name>.py (dashes become underscores)
and exposes build() -> common.Prop.  stats.json is written next to the shots
(or next to --out when no shots are asked for) and is what CATALOG.md and the
gallery read.
"""

import argparse
import importlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import common  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument('--prop', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--shots', default=None)
ap.add_argument('--samples', type=int, default=128)
ap.add_argument('--texture-size', type=int, default=1024)
ap.add_argument('--no-textures', action='store_true')
args = ap.parse_args(argv)

module = importlib.import_module(args.prop.replace('-', '_'))
prop = module.build()
prop.finalize()
if not args.no_textures:
    common.bake_textures(prop, args.texture_size)
os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
prop.export(args.out)

stats = prop.stats()
stats_dir = args.shots or os.path.dirname(os.path.abspath(args.out))
os.makedirs(stats_dir, exist_ok=True)
with open(os.path.join(stats_dir, 'stats.json'), 'w', encoding='utf-8') as fh:
    json.dump(stats, fh, indent=2)
print('PROP %s: %d triangles, size %s, nodes %s' % (
    stats['name'], stats['triangles'], stats['size'], ', '.join(stats['nodes'])))

if args.shots:
    for path in common.render_studio(prop, args.shots, args.samples):
        print('SHOT', path)
