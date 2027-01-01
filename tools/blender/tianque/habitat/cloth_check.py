"""Does the throw go through anything? Signed distance of its corners, edges and faces to
the cushions, the top and front of the cupboards and the wall, and its own folds.

  blender -b --python-exit-code 1 -P tools/blender/tianque/habitat/cloth_check.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import drape

LEAST = .0012                              # of both sides of the cloth, in metres


def main():
    p, faces, _, _ = drape.get('throw')
    p = np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)            # back to Blender's axes
    names = ['cushion 1', 'cushion 2', 'cushion 3', 'bench top', 'cupboards', 'wall', 'floor']
    edges = np.array(sorted({tuple(sorted(e)) for f in faces for e in zip(f, f[1:] + f[:1])}))
    probes = np.concatenate([p, p[edges].mean(axis=1), np.array([p[list(f)].mean(axis=0) for f in faces])])
    failed = 0
    for name, tree in zip(names, drape.trees(drape.under_throw())):
        d = np.array([drape.clearance(Vector(v), [tree])[0] for v in probes.tolist()])
        inside = int((d < 0).sum())
        print('CLOTH %-10s nearest %+.2f mm, %d of %d points inside' % (name, d.min() * 1000, inside, len(d)))
        failed += inside + int(d.min() < LEAST)
    tree = BVHTree.FromPolygons([Vector(v) for v in p.tolist()], faces)
    crossed = {tuple(sorted(pair)) for pair in tree.overlap(tree) if not set(faces[pair[0]]) & set(faces[pair[1]])}
    print('CLOTH its own folds: %d pairs of %d faces cross' % (len(crossed), len(faces)))
    if failed or crossed:
        raise SystemExit('CLOTH the throw goes through something')
    print('CLOTH clear')


main()
