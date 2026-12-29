"""A clay picture of the simulated cloth. blender -b --python clothlook.py -- in.npz out.png views"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import make, types
src = sys.argv[sys.argv.index('--') + 1]
d = np.load(src)
def normals(v, faces):
    n = np.zeros_like(v)
    g = np.cross(v[faces[:, 1]] - v[faces[:, 0]], v[faces[:, 2]] - v[faces[:, 0]])
    for k in range(3):
        np.add.at(n, faces[:, k], g)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
f = np.concatenate([d['three'], d['four'][:, [0, 1, 2]], d['four'][:, [0, 2, 3]]])
v = d[os.environ.get('POSE', 'v')]
part = dict(v=v, f=f, n=normals(v, f), material='canvas')
old = make.parts
make.parts = lambda name, only=None: [('cloth', part)] if name == 'cloth' else old(name, only)
sys.argv = sys.argv[:sys.argv.index('--')] + ['--', sys.argv[sys.argv.index('--') + 2], 'cloth', sys.argv[sys.argv.index('--') + 3], '900']
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'look.py'), encoding='utf8').read())
