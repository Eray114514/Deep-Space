"""Light the raw meshes: how much sky every corner sees, and what the work
lights lay on the paint. Run by Blender for its ray caster.

  blender -b -P bake.py [-- Name,Name...]

Reads  assets-src/zhenhai/raw/<Name>_{Shell,Trim}.npz and <Name>_floods.npy
Writes assets-src/zhenhai/bake/<Name>_{Shell,Trim}.{vtx,idx,npz}, floods.npy
The corner layout is that of tianque/build.py: position, normal, sheet uv,
sheet axis, paint, finish code. The .npz keeps the outlines for dress.py.
"""
import sys
import time
from pathlib import Path
import numpy as np

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent / 'tianque'))
from rays import Rays

raw, out = (here.parents[2] / 'assets-src' / 'zhenhai' / k for k in ('raw', 'bake'))
GATE = np.array([210., -5700., 1910.])      # layout.py
LOCAL = ('Gate', 'DoorUpper', 'DoorLower')
started = time.monotonic()


def say(*words): print(*words, round(time.monotonic() - started, 1), 's', flush=True)


def unit(a): return a / np.maximum(1e-9, np.linalg.norm(a, axis=1, keepdims=True))


def painted(kind): return np.abs(kind) < .1


def cut(d, floods, pitch):
    """Quarter the sheets the lights fall on until a pool shows on them."""
    sizes = d['sizes'].astype('i')
    start = np.cumsum(sizes) - sizes
    quads = np.nonzero((sizes == 4) & painted(d['coat'][start, 3]))[0]
    if not len(quads) or not len(floods): return d
    p = d['pos'][start[quads, None] + np.arange(4)]
    centre = p.mean(1)
    span = np.stack([np.maximum(np.linalg.norm(p[:, 1] - p[:, 0], axis=1), np.linalg.norm(p[:, 2] - p[:, 3], axis=1)),
                     np.maximum(np.linalg.norm(p[:, 3] - p[:, 0], axis=1), np.linalg.norm(p[:, 2] - p[:, 1], axis=1))], axis=1)
    half = np.linalg.norm(span, axis=1) * .5
    normal = d['face'][start[quads]]
    want = np.ones((len(quads), 2), 'i')
    for x, y, z, _, _, _, _, power, reach in floods:
        near = np.nonzero((np.abs(centre - (x, y, z)) < (reach * .8 + half)[:, None]).all(1))[0]
        ray = np.array((x, y, z)) - centre[near]
        far = np.linalg.norm(ray, axis=1)
        near = near[(far < reach * .8 + half[near]) & ((ray * normal[near]).sum(1) > -1)]
        want[near] = np.maximum(want[near], np.ceil(span[near] / (reach * pitch)).astype('i'))
    want = np.minimum(want, 14)
    pick = np.nonzero(want.prod(1) > 1)[0]
    if not len(pick): return d
    keep = np.ones(len(sizes), bool)
    keep[quads[pick]] = False
    corner = np.repeat(keep, sizes)
    out = {k: [d[k][corner]] for k in ('pos', 'normal', 'face', 'coat', 'uv', 'axis')}
    count = [sizes[keep]]
    for nu, nv in np.unique(want[pick], axis=0):
        ids = quads[pick[(want[pick] == (nu, nv)).all(1)]]
        i, j = (g.ravel() for g in np.meshgrid(np.arange(nu), np.arange(nv), indexing='ij'))
        u = np.stack([i, i + 1, i + 1, i], 1) / nu
        v = np.stack([j, j, j + 1, j + 1], 1) / nv
        w = np.stack([(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], 2)      # cell, corner, source
        for k in out:
            src = d[k][start[ids, None] + np.arange(4)]
            out[k].append(np.einsum('cks,nsj->nckj', w, src).reshape(-1, src.shape[2]).astype(d[k].dtype))
        count.append(np.full(len(ids) * len(i), 4))
    d = {k: np.concatenate(v) for k, v in out.items()}
    d['sizes'] = np.concatenate(count)
    return d


def fans(sizes):
    start = np.cumsum(sizes) - sizes
    rows = []
    for k in np.unique(sizes):
        a = start[sizes == k]
        rows += [np.stack([a, a + i, a + i + 1], 1) for i in range(1, k - 1)]
    return np.concatenate(rows)


def openness(d, rays, at):
    """Near and far sky. Large sheets are sampled a little way in, so that a
    joint beside a corner does not darken all of one; small ones once."""
    sizes = d['sizes'].astype('i')
    start = np.cumsum(sizes) - sizes
    poly = np.repeat(np.arange(len(sizes)), sizes)
    centre = np.add.reduceat(d['pos'], start) / sizes[:, None]
    away = np.linalg.norm(d['pos'] - centre[poly], axis=1)
    size = np.maximum.reduceat(away, start)
    broad = size > (9 if at is not None else 60)
    inset = 3. if at is not None else 24.
    lift = .12 if at is not None else .8
    point, turn = np.zeros(len(poly), 'i'), broad[poly]
    small = np.nonzero(~broad)[0]
    step = np.minimum(.42, inset / np.maximum(.01, away[turn]))[:, None]
    n = np.concatenate([d['face'][start[small]], d['normal'][turn]])
    p = np.concatenate([centre[small], d['pos'][turn] * (1 - step) + centre[poly[turn]] * step])
    # Marks lie on the deck without shading it.
    on = (n[:, 1] > .9) & (np.abs(p[:, 1] + 15.75) < .45) if at is not None else np.zeros(len(p), bool)
    p = p + n * np.where(on, .5, lift)[:, None]
    if at is not None: p = p + at
    seen = np.zeros(len(sizes), 'i')
    seen[small] = np.arange(len(small))
    point[~turn] = seen[poly[~turn]]
    point[turn] = len(small) + np.arange(turn.sum())
    def sky(p, n):
        p, n = p.astype('f'), n.astype('f')
        if at is not None: return .5 * rays.visibility(p, n, 26, 12) + .5 * rays.visibility(p, n, 420, 16)
        return .42 * rays.visibility(p, n, 130, 10) + .58 * rays.visibility(p, n, 1700, 14)
    out = sky(p, n)[point]
    if at is None:
        # A hatch over the middle of a cover hides the one sample, not the cover:
        # ask again at its corners.
        again = np.nonzero((~broad & (size > 4))[poly] & (out < .2))[0]
        if len(again):
            q = d['pos'][again] * .88 + centre[poly[again]] * .12 + d['normal'][again] * lift
            out[again] = np.maximum(out[again], sky(q, d['normal'][again]))
    return out


def spill(pos, normal, floods, rays):
    """Irradiance of the work lights, with cast shadows (tianque/build.py)."""
    lit = np.zeros(len(pos), 'f')
    if not len(floods) or not len(pos): return lit
    order = np.argsort(pos[:, 2], kind='stable')
    line = pos[order, 2]
    pairs = []
    for x, y, z, ax, ay, az, _, power, reach in floods:
        ids = order[slice(*np.searchsorted(line, (z - reach, z + reach)))]
        ray = np.array((x, y, z)) - pos[ids]
        d = np.linalg.norm(ray, axis=1)
        near = (d < reach) & (d > .01)
        ids, ray, d = ids[near], ray[near], d[near]
        ray /= d[:, None]
        soft = (reach * .12) ** 2
        gain = power * np.maximum(0, (ray * normal[ids]).sum(1)) * np.minimum(2.4, ((reach / 3) ** 2 + soft) / (d * d + soft)) * (1 - (d / reach) ** 4) ** 2
        beam = np.clip((-(ray @ np.array((ax, ay, az))) + .1) / .45, 0, 1)
        gain *= beam * beam * (3 - 2 * beam)
        keep = gain > .004
        pairs.append((ids[keep], gain[keep], ray[keep], d[keep], np.full(keep.sum(), reach)))
    ids, gain, ray, d, reach = map(np.concatenate, zip(*pairs))
    clear = rays.cast((pos[ids] + normal[ids] * (.05 + reach * .0008)[:, None]).astype('f'), ray.astype('f'), (d - reach * .02).astype('f')) > 1e8
    return np.bincount(ids[clear], gain[clear], len(pos)).astype('f')


def main():
    tail = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = tail[0].split(',') if tail else None
    out.mkdir(parents=True, exist_ok=True)
    parts, floods, solid, tris, base = {}, [], [], [], 0
    for path in sorted(raw.glob('*_floods.npy')):
        f = np.load(path)
        if path.stem.split('_')[0] in LOCAL and len(f): f[:, :3] += GATE
        if len(f): floods.append(f)
    floods = np.concatenate(floods)
    np.save(out / 'floods.npy', floods)
    for path in sorted(raw.glob('*.npz')):
        name = path.stem.split('_')[0]
        at = GATE if name in LOCAL else None
        with np.load(path) as f: d = {k: f[k] for k in f.files if k != 'tris'}
        d['sizes'] = d['sizes'].astype('i')
        points = d['pos'] if at is None else d['pos'] + at
        solid.append(points.astype('f'))
        tris.append(fans(d['sizes']) + base)
        base += len(points)
        if only and name not in only: continue
        parts[path.stem] = d, at
    rays = Rays(np.concatenate(solid), np.concatenate(tris).astype('i'), True)
    say(len(floods), 'floods,', base, 'corners')
    del solid, tris
    for stem, (d, at) in parts.items():
        lights = floods if at is None else np.concatenate([floods[:, :3] - at, floods[:, 3:]], 1)
        np.savez(out / (stem + '.npz'), xyz=(d['pos'] if at is None else d['pos'] + at).astype('f'), sizes=d['sizes'],
                 coat=d['coat'][np.cumsum(d['sizes']) - d['sizes']])
        d = cut(d, lights, .1 if stem.startswith((*LOCAL, 'Keep0')) else .19)      # pilots berth at Keep0 only
        coat = d['coat'].copy()
        kind = coat[:, 3].copy()
        paint = painted(kind)
        light = openness(d, rays, at)
        # The harbours open on the planet: what sky their walls see is all
        # cloud and sea, and none of it black.
        if stem.startswith('Keep'): light = 1 - (1 - light) ** 1.6
        shade = paint | ((kind > .1) & (kind < .6)) | ((kind > 1.5) & (kind < 4))
        coat[shade, :3] *= (np.maximum(.2, .12 + .88 * light[shade]) ** 1.65)[:, None]
        coat[:, :3] = np.round(np.sqrt(np.clip(coat[:, :3], 0, 1)) * 255) ** 2 / 65025
        there = d['pos'][paint] + (0 if at is None else at)
        glow = spill(there, d['normal'][paint], floods, rays)
        coat[paint, 3] = -22 - np.minimum(5.8, glow)
        coat[(kind > .5) & (kind < 1.5), 3] = 1.25 if stem.startswith(('Keep', 'Gate')) else 1.
        ix = fans(d['sizes'])
        a, b, c = (d['pos'][ix[:, i]] for i in range(3))
        ix = ix[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-6]
        data = np.column_stack([d['pos'], d['normal'], d['uv'], d['axis'], coat]).astype('<f4')
        assert np.isfinite(data).all(), stem
        data.tofile(out / (stem + '.vtx'))
        ix.astype('<u4').tofile(out / (stem + '.idx'))
        say(stem, len(data), 'corners', len(ix), 'triangles, lit', int((glow > .02).sum()), 'in')


main()
