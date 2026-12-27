"""Generate the yard's meshes without Blender's window or graphics card.

  python forge.py [Name,Name...]      -> assets-src/zhenhai/raw/<Name>.npz
"""
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import layout
from works import fine

raw = Path(__file__).resolve().parents[3] / 'assets-src' / 'zhenhai' / 'raw'


def hashed(rows):
    """64-bit row hashes for welding large integer tables."""
    h = np.zeros(len(rows), np.uint64)
    for i in range(rows.shape[1]):
        h = (h ^ rows[:, i].astype(np.int64).astype(np.uint64)) * np.uint64(0x9E3779B97F4A7C15)
        h ^= h >> np.uint64(29)
    return h


def unit(a):
    return a / np.maximum(1e-12, np.linalg.norm(a, axis=1, keepdims=True))


def tessellate(soup):
    """Flatten a soup to per-corner streams, a triangle list and its polygons."""
    pos, fnorm, coat, smooth, chart, tris, sizes = [], [], [], [], [], [], []
    base = 0
    for k, (V, C, S, U) in sorted(soup.groups.items()):
        v, c, sm, uv = np.concatenate(V), np.concatenate(C), np.concatenate(S), np.concatenate(U)
        n = np.cross(v, np.roll(v, -1, axis=1)).sum(axis=1)
        area = np.linalg.norm(n, axis=1)
        keep = area > 1e-5
        v, c, sm, uv, n = v[keep], c[keep], sm[keep], uv[keep], n[keep] / area[keep, None]
        m = len(v)
        pos.append(v.reshape(-1, 3))
        fnorm.append(np.repeat(n, k, axis=0))
        coat.append(np.repeat(c, k, axis=0))
        smooth.append(np.repeat(sm, k))
        chart.append(uv.reshape(-1, 2))
        sizes.append(np.full(m, k))
        idx = np.arange(m * k).reshape(m, k) + base
        for i in range(1, k - 1): tris.append(np.stack([idx[:, 0], idx[:, i], idx[:, i + 1]], axis=1))
        base += m * k
    pos, fnorm = np.concatenate(pos), np.concatenate(fnorm)
    coat = np.concatenate(coat).astype('f')
    smooth, chart, tris = np.concatenate(smooth), np.concatenate(chart), np.concatenate(tris)
    normal = fnorm.copy()
    if smooth.any():
        # Average only among curved faces. Flat end caps keep a crisp rim.
        ids = np.nonzero(smooth)[0]
        _, inv = np.unique(hashed(np.round(pos[ids] * 200).astype(np.int64)), return_inverse=True)
        acc = np.zeros((inv.max() + 1, 3))
        np.add.at(acc, inv, fnorm[ids])
        normal[ids] = unit(acc)[inv]
    # Sheet coordinates in metres: one projection per polygon.
    ref = np.where((np.abs(fnorm[:, 1]) > .87)[:, None], np.array([[0., 0., 1.]]), np.array([[0., 1., 0.]]))
    axis = unit(np.cross(ref, fnorm))
    other = np.cross(fnorm, axis)
    uv = np.stack([(pos * axis).sum(1), (pos * other).sum(1)], axis=1)
    explicit = ~np.isnan(chart[:, 0])
    uv[explicit] = chart[explicit]
    return dict(pos=pos, normal=normal.astype('f'), face=fnorm.astype('f'), coat=coat, uv=uv, axis=axis.astype('f'), tris=tris.astype('u4'),
                sizes=np.concatenate(sizes).astype('u1'))


def forge(name):
    started = time.monotonic()
    soup = dict(layout.assemblies([name]))[name]()
    if name in layout.LOCAL: soup.merge(fine(soup))
    lamps = soup.lamps + (fine(soup).lamps if name not in layout.LOCAL else [])
    counts = []
    for layer, part in (('Shell', None if name in layout.LOCAL else soup), ('Trim', soup if name in layout.LOCAL else fine(soup))):
        path = raw / ('%s_%s.npz' % (name, layer))
        if not part or not part.groups:
            path.unlink(missing_ok=True)
            continue
        d = tessellate(part)
        counts.append(len(d['tris']))
        np.savez(path, **d)
    np.save(raw / (name + '_floods.npy'), np.array(lamps, 'd').reshape(-1, 9))
    return '%-9s %s triangles  %4.1f s' % (name, ' + '.join('%7d' % n for n in counts), time.monotonic() - started)


def main():
    raw.mkdir(parents=True, exist_ok=True)
    only = sys.argv[1].split(',') if len(sys.argv) > 1 else None
    names = [name for name, _ in layout.assemblies(only)]
    with ProcessPoolExecutor(min(4, len(names))) as pool:
        for line in pool.map(forge, names): print(line, flush=True)


if __name__ == '__main__':
    main()
