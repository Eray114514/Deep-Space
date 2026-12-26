"""ARGALI XR-6, build script.
Blender 5.3 -b --factory-startup --python-exit-code 1 -P tools/blender/rover/argali.py -- <view> ... [--out dir] [--clay]
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from form import *
import form
import palette
palette.install()
import body, wheels
args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
opt = lambda k, d=None: args[args.index(k)+1] if k in args else d
out = Path(opt('--out', str(ROOT/'test-results/rover/new')))
out.mkdir(parents=True, exist_ok=True)

frames = body.build()
wheels.build()
import fittings
fittings.build(frames)
if '--bare' not in args:
    import cabin
    cabin.build()
print('objects', len(bpy.data.objects), 'faces', sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH'), flush=True)
import stage
stage.shoot([a for a in args if a in stage.SHOTS], out, int(opt('--samples', 40)), int(opt('--width', 1500)))
