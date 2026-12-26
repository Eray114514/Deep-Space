"""STORK build script; same arguments as argali.py, plus --with (the rover under it)."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from form import *
import palette
palette.install()
import body, wheels, fittings
from palette import clear
mat('clear', 'dfe8ee', 0, .04); clear(M['clear'], (.94, .96, .97))
args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
opt = lambda k, d=None: args[args.index(k)+1] if k in args else d
out = Path(opt('--out', str(ROOT/'test-results/rover/new')))
import hoist
hoist.build()
lift = hoist.DOCK.z
for o in SC.objects:
    if o.parent is None:
        o.location.z += lift
        o.location.y += hoist.DOCK.y
if '--with' in args:
    frames = body.build(); wheels.build(); fittings.build(frames)
    for s in SIDES:
        for (x, y), z in zip(hoist.EYE, (2.605, 2.362)):
            wheels.place('hook', (s*x, y+hoist.DOCK.y, z))
            cyl('line', (s*x, y+hoist.DOCK.y, z+.25), (s*x, y+hoist.DOCK.y, lift+.15), .010, 'cable')
print('objects', len(bpy.data.objects), 'faces', sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH'), flush=True)
import stage
stage.shoot([a for a in args if a in stage.SHOTS], out, int(opt('--samples', 40)), int(opt('--width', 1500)))
