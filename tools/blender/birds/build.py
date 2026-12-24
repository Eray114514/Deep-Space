"""blender -b --factory-startup --threads 4 --python-exit-code 1 --python tools/blender/birds/build.py -- goose"""
import importlib
from pathlib import Path
import sys
import bpy

here = Path(__file__).parent.resolve()
sys.path.insert(0, str(here))
from plumage import Skin

out = here.parents[2] / 'assets' / 'life'
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
for species in sys.argv[sys.argv.index('--') + 1:]:
    anatomy = importlib.import_module(species)
    for lod in (2, 1, 0):
        skin = Skin(lod)
        anatomy.model(skin)
        skin.save(out / f'{species}-{lod}.bin')
