"""Set the port's repeated bays and small works down on the yard. The
catalogue is Tianque's (districts.glb, kit.glb): the same yards build both.

  blender -b -P dress.py -- seat Name,Name...   bays on some assemblies
  blender -b -P dress.py -- gather              -> assets/zhenhai/zhenhai-districts.bin
  blender -b -P dress.py -- small               -> bake/Berth.kit, round D04

Only tianque/ is on the path here: both folders have a kit.py and a layout.py.
"""
import json
import math
import random
import sys
import time
from pathlib import Path
import numpy as np

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent / 'tianque'))
import districts
import kit
import mounts
from mathutils import Vector
from rays import Rays

root = here.parents[2]
out = root / 'assets-src' / 'zhenhai' / 'bake'
target = root / 'assets' / 'zhenhai'
GATE = Vector((210, -5700, 1910))
started = time.monotonic()
# How much of an assembly the great bays may crowd; the rest stays armour.
SHARE = {'Crown': .55, 'Keep0': .25, 'Keep1': .25, 'Keep2': .25, 'Rail': .4, 'Sail': .45, 'Ties': .35, 'Pylons': .35, 'Cradles': .2,
         'HullA': .16, 'HullB': .12, 'HullC': .22}
BARE = ('Gate', 'DoorUpper', 'DoorLower', 'Vanes')


def say(*words): print(*words, round(time.monotonic() - started, 1), 's', flush=True)


class Hull(mounts.Hull):
    """Polygons of one assembly as bake.py left them."""
    def __init__(self, name):
        self.name = name
        xyz, sizes, coat = [], [], []
        for layer in ('Shell', 'Trim'):
            path = out / ('%s_%s.npz' % (name, layer))
            if not path.exists(): continue
            with np.load(path) as f:
                for rows, k in ((xyz, 'xyz'), (sizes, 'sizes'), (coat, 'coat')): rows.append(f[k])
        self.xyz, self.sizes, coat = map(np.concatenate, (xyz, sizes, coat))
        self.sizes = self.sizes.astype('i')
        self.paint = coat[:, :3]
        self.lit = (np.abs(coat[:, 3]) > .1) & ((coat[:, 3] < .1) | (coat[:, 3] > .6))
        self.start = np.cumsum(self.sizes) - self.sizes


def names(): return sorted({p.stem.split('_')[0] for p in out.glob('*_*.npz')})


def quiet(at, cell=2600.):
    """Same number for everything within a cell, so that works stand in lots."""
    return random.Random('zhenhai/%d/%d/%d' % tuple(math.floor(v / cell) for v in at)).random()


def seat(name):
    hull, rows = Hull(name), []
    mounts.foundations(hull, rows)
    share = SHARE.get(name, .3)
    rows = [m for m in rows if quiet(m[11:14]) < share and not near_gate(m[11:14], 900)]
    first = len(rows)
    mounts.skins(hull, rows)
    rows = rows[:first] + [m for m in rows[first:] if not near_gate(m[11:14], 700)]
    # The whitest sheets of the catalogue burn out over a whole face. The roofs
    # of the arms stand square to the sun and take one shade less again.
    step, most = mounts.QUIET + mounts.BUSY, 2 if name.startswith('Arm') else 3
    for m in rows[first:]:
        while m[0] >= districts.SKIN + (most + 1) * step: m[0] -= step
    mounts.raise_bays(rows, first)
    np.save(out / (name + '.seats.npy'), np.array(rows, 'f').reshape(-1, 14))
    say(name, first, 'bays,', len(rows) - first, 'skins')


def near_gate(p, reach): return (Vector(p) - GATE - Vector((0, 0, 300))).length < reach


# Berth axes: room for the interior, then the way out over the shelf and the
# cone in which a returning pilot may ask for the berth. As in yardtest.js.
LANES = np.array([((-130, -60, -320), (130, 80, 20)), ((-90, -40, 0), (90, 80, 260)), ((-90, -60, 200), (90, 70, 9000)), ((-290, -50, 290), (290, 300, 780))], 'f')


def clear_of_lane(m):
    """Nothing repeated may stand in the way out of D04."""
    extent = []
    for k in range(districts.BAYS):
        f = []
        for level in 'BMF':
            yard = mounts.Yard('District%d%s' % (k, level), False)
            districts.bay(yard, k, level)
            f += [p for c, row in yard.faces for p in row]
        f = np.array(f)
        extent.append((f.min(0), f.max(0)))
    kind = m[:, 0].astype(int)
    lo, hi = (np.array([e[i] for e in extent], 'f')[kind] for i in (0, 1))
    corners = np.stack([sum(m[:, 2 + 3 * j:5 + 3 * j] * (hi if c >> j & 1 else lo)[:, j:j + 1] for j in range(3)) for c in range(8)]) + m[:, 11:14] - np.array(GATE, 'f')
    a, b = corners.min(0), corners.max(0)
    return ~np.array([((a < v[1]) & (b > v[0])).all(1) for v in LANES]).any(0)


def gather():
    m = np.concatenate([np.load(p) for p in sorted(out.glob('*.seats.npy'))])
    points, tris, _ = mounts.tree_of([Hull(n) for n in names()])
    n = m[:, 5:8] / np.linalg.norm(m[:, 5:8], axis=1, keepdims=True)
    at = np.concatenate([m[:, 11:14] + m[:, 2:5] * (1000 * s) + n * 8 for s in (-.38, 0, .38)]).astype('f')
    rays = Rays(points, tris, True)
    d, face = rays.cast(at, np.concatenate((n, n, n)).astype('f'), 9000, True)
    rays.close()
    seen = ((d > 1e8) | (face < 0)).reshape(3, -1).any(0) & clear_of_lane(m)
    say(len(m), 'bays,', int(seen.sum()), 'in sight')
    m[seen].astype('<f4').tofile(target / 'zhenhai-districts.bin')


def small():
    """Plating and plant on every broad face within reach of the berth."""
    palette = {k: tuple(v) for k, v in json.loads((root / 'assets-src/station/build/palette.json').read_text())['P'].items()}
    hulls = [Hull(n) for n in names()]
    points, tris, lit = mounts.tree_of(hulls)
    m = np.fromfile(target / 'zhenhai-districts.bin', '<f4').reshape(-1, 14)
    m = m[np.linalg.norm(m[:, 11:14] - np.array(GATE), axis=1) < 5200]
    if len(m):
        extra, quads = mounts.boxes(m)
        tris = np.concatenate((tris, quads + len(points)))
        points, lit = np.concatenate((points, extra)), np.concatenate((lit, np.ones(len(quads), bool)))
    corner = points[tris]
    lo, hi = np.array(GATE) - 3600, np.array(GATE) + 3600
    near = ((corner.min(1) < hi) & (corner.max(1) > lo)).all(1)
    shop = mounts.Dock('dock/zhenhai', palette, mounts.grow(points, tris[near]), lit[near])
    hull = next(h for h in hulls if h.name == 'Keep0')
    hull.name = 'Passenger'      # the closest pitch of the catalogue
    inside = lambda ring: (sum(ring, Vector()) / len(ring) - GATE).length < 3300
    broad = hull.broad
    hull.broad = lambda least: (row for row in broad(least) if inside(row[0]))
    fields = list(mounts.clothe(shop, hull))
    say(len(fields), 'faces,', len(shop.kits), 'works')
    glazing = Rays(points, tris[lit], True)
    rays = Rays(points, tris, True)
    mounts.sheathe(shop, fields, rays, glazing)
    rows = np.array([(kit.INDEX[n], *at, *x, *y, gain, 0) for n, at, x, y, gain, _ in shop.kits], 'f')
    at, x, y = rows[:, 1:4], rows[:, 4:7], rows[:, 7:10]
    p = at - np.array(GATE, 'f')
    rows = rows[~((np.abs(p[:, 0]) < np.where(p[:, 2] < 214, 214, 92)) & (p[:, 2] > -4) & (p[:, 2] < 900) & (p[:, 1] > -80) & (p[:, 1] < 120))]
    at, x, y = rows[:, 1:4], rows[:, 4:7], rows[:, 7:10]
    walled = np.array([kit.PARTS[int(k)][5] == 'w' for k in rows[:, 0]])
    n = np.where(walled[:, None], np.cross(x, y), y)
    sky = .5 * rays.visibility(at + n * 9, n, 90, 16) + .5 * rays.visibility(at + n * 9, n, 1200, 16)
    rows[:, 10] *= np.maximum(.2, .12 + .88 * sky) ** 1.65
    floods = np.load(out / 'floods.npy')
    from_lamp = light(at + n * 5, n, floods, rays)
    rows[:, 11] = from_lamp
    rows = rows[sky > .06]
    rows.astype('<f4').tofile(out / 'Berth.kit')
    say(len(rows), 'of', len(shop.kits), 'works set down')


def light(pos, normal, floods, rays):
    total = np.zeros(len(pos), 'f')
    for x, y, z, ax, ay, az, _, power, reach in floods:
        ray = np.array((x, y, z)) - pos
        d = np.linalg.norm(ray, axis=1)
        ids = np.nonzero(d < reach)[0]
        if not len(ids): continue
        ray, d = ray[ids] / d[ids, None], d[ids]
        soft = (reach * .12) ** 2
        gain = power * np.maximum(0, (ray * normal[ids]).sum(1)) * np.minimum(2.4, ((reach / 3) ** 2 + soft) / (d * d + soft)) * (1 - (d / reach) ** 4) ** 2
        beam = np.clip((-(ray @ np.array((ax, ay, az))) + .1) / .45, 0, 1)
        gain *= beam * beam * (3 - 2 * beam)
        keep = gain > .01
        if not keep.any(): continue
        clear = rays.cast((pos[ids[keep]]).astype('f'), ray[keep].astype('f'), (d[keep] - reach * .02).astype('f')) > 1e8
        total[ids[keep][clear]] += gain[keep][clear]
    return total


args = sys.argv[sys.argv.index('--') + 1:]
if args[0] == 'seat':
    for name in args[1].split(','): seat(name)
else: dict(gather=gather, small=small)[args[0]]()
