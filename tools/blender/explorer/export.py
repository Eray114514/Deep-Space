"""Gather every part into the arrays the game's loader wants.

blender -b --python export.py -- <raw folder> [detail]
Works out what each vertex is skinned to, how much sky it sees, and leaves out
what nothing can see. pack-explorer.mjs turns the result into the GLB.
"""
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import field, jets, knocks, make, palette, soma
from field import F, ramp
from soma import ARM, UPPER, FORE

# In the order src/surface/explorer/rig.js has them.
BONES = ['pelvis', 'waist', 'chest', 'head']
ARM_BONES = ['clavicle', 'shoulder', 'upperArm', 'upperTwist', 'elbow', 'forearm', 'foreTwist', 'hand']
LEG_BONES = ['hip', 'thigh', 'thighTwist', 'knee', 'shin', 'foot', 'toe']
for side in ('left', 'right'):
    BONES += [f'{b}:{side}' for b in ARM_BONES]
for side in ('left', 'right'):
    BONES += [f'{b}:{side}' for b in LEG_BONES]
BONES.append('projector')                # the barrel on the left forearm, which comes out
INDEX = {b: i for i, b in enumerate(BONES)}
RIGID = {'spine': 'waist', 'upperArm': 'upperTwist', 'forearm': 'foreTwist', 'thigh': 'thighTwist'}
# The wearer sees all but what is round their own head and on their back.
SECTION = {'helmet': 'upper', 'collar': 'upper', 'neck': 'upper', 'pack': 'pack', 'tank': 'pack', 'hose': 'pack', 'cable': 'upper',
           'harness': 'upper', 'pauldron': 'upper', 'arm-tag': 'upper'}


# What is knocked against things loses its paint; the broad plates hardly do.
KNOCKED = {'pauldron': .8, 'pauldron-lame': .9, 'elbow': 1., 'gauntlet': 1., 'knee': 1., 'knee-lames': .8, 'shin': .9, 'boot-shell': 1., 'pack-side': .7, 'tank-cowl': .8, 'tank-hood': .7}
PAINTED = ('pearl', 'petrol', 'sand', 'orange', 'graphite')
# And where one kneels, and what is kicked against stones, has it off the flats too.
FRONT = {
    'knee': lambda v, n: .60 * np.exp(-((np.abs(v[:, 0]) - .095) / .034)**2 - ((v[:, 1] - .505) / .040)**2) * ramp(.55, .90, -n[:, 2]),
    'boot-shell': lambda v, n: .62 * ramp(-.130, -.180, v[:, 2]) * ramp(.105, .060, v[:, 1]),
    'shin': lambda v, n: .42 * ramp(.33, .24, v[:, 1]) * ramp(.6, .95, -n[:, 2]),
}


# In the dark until the head goes back or the chin comes up.
UNDER = ('helmet-seal', 'helmet-core', 'collar-inner', 'neck-ring', 'helmet-band', 'collar', 'collar-base')


STILL = [INDEX[b] for b in ('chest', 'shin:left', 'shin:right')]


def hats(x, stops):
    """Weights that pass from one bone to the next at the given places."""
    w = np.zeros((len(x), len(stops) + 1))
    on = np.ones(len(x))
    for k, (a, b) in enumerate(stops):
        t = ramp(a, b, x)
        w[:, k] = on * (1 - t)
        on = on * t
    w[:, len(stops)] = on
    return w


def soft(v):
    s = soma.mirrored(v)
    right = v[:, 0] > 0
    W = np.zeros((len(v), len(BONES)))
    y = v[:, 1]
    trunk = hats(y, [(1.02, 1.12), (1.16, 1.29)])
    q = ARM.to(s)
    t = q[:, 1]
    d = soma.trunk(v) - soma.arm(s)
    # (the side only goes along with the arm where the two are sewn together)
    sewn = ramp(.150, .085, t)
    on_arm = ramp(-.055, .040, t) * ramp(0, 1, (d + .004 + .026 * sewn) / (.010 + .055 * sewn)) * ramp(.70, .85, y + s[:, 0] * .9)
    arm = hats(t, [(-.03, .03), (.035, .110), (.13, .22), (.245, .295), (.305, .360), (.37, .46)])
    names = ['clavicle', 'shoulder', 'upperArm', 'upperTwist', 'elbow', 'forearm', 'foreTwist']
    g = np.where(v[:, 2] > 0, .02, 0)
    on_leg = ramp(1.00, .90, y - g) * (1 - on_arm)
    leg = hats(-y, [(-.930, -.850), (-.80, -.66), (-.575, -.530), (-.500, -.445)])
    legs = ['hip', 'thigh', 'thighTwist', 'knee', 'shin']
    for k, b in enumerate(('pelvis', 'waist', 'chest')):
        W[:, INDEX[b]] = trunk[:, k] * (1 - on_arm) * (1 - on_leg)
    # the seat and crotch follow both legs a little
    lean = ramp(-.045, .045, v[:, 0])
    for side, share in (('right', lean), ('left', 1 - lean)):
        a = on_arm * (right if side == 'right' else ~right)
        for k, b in enumerate(names):
            W[:, INDEX[f'{b}:{side}']] += a * arm[:, k]
        for k, b in enumerate(legs):
            W[:, INDEX[f'{b}:{side}']] += on_leg * share * leg[:, k]
    return W


def boot_weights(v, side):
    """The shaft bends at the ankle and the sole at the ball of the foot."""
    W = np.zeros((len(v), len(BONES)))
    y, z = v[:, 1], v[:, 2]
    shin = ramp(.120, .205, y + z * .25)
    toe = ramp(-.098, -.142, z) * (1 - shin)
    W[:, INDEX[f'shin:{side}']] = shin
    W[:, INDEX[f'toe:{side}']] = toe
    W[:, INDEX[f'foot:{side}']] = 1 - shin - toe
    return W


def strap_weights(v, bone):
    return soft(v)


def rigid(v, name):
    W = np.zeros((len(v), len(BONES)))
    W[:, INDEX[name]] = 1
    return W


def flexed(v):
    """The hose hangs between the chest and the waist."""
    return soft(v * field.V(.0, 1, .0) + field.V(.0, 0, 0))


SOFT = {'suit', 'braces', 'brace-buckles', 'arm-band', 'elbow-strap', 'thigh-straps', 'knee-strap', 'harness', 'harness-bridge', 'belt', 'zip', 'zip-teeth', 'cinch', 'thigh-pocket'}


def hinged(v, down, above, on, below, side, share):
    """A guard over a joint gives at both ends, with the limb on either side."""
    W = np.zeros((len(v), len(BONES)))
    up, lo = share * ramp(.006, .062, -down), share * ramp(.006, .062, down)
    W[:, INDEX[f'{above}:{side}']] = up
    W[:, INDEX[f'{below}:{side}']] = lo
    W[:, INDEX[f'{on}:{side}']] = 1 - up - lo
    return W


def weigh(key, r, v, side):
    bone = r['bone']
    if key == 'elbow':
        return hinged(v, ARM.to(soma.mirrored(v))[:, 1] - soma.UPPER, 'upperTwist', 'elbow', 'forearm', side, .62)
    if key in ('knee', 'knee-lames'):
        return hinged(v, .515 - v[:, 1], 'thighTwist', 'knee', 'shin', side, .62 if key == 'knee-lames' else .22)
    if key in SOFT:
        return soft(v)
    if key in ('boot', 'boot-sole', 'boot-shell', 'boot-strap', 'boot-ratchet'):
        return boot_weights(v, side)
    if ':' in bone:
        bone, side = bone.split(':')
    bone = RIGID.get(bone, bone)
    return rigid(v, bone if bone in INDEX else f'{bone}:{side}')


def section(key):
    for k, s in SECTION.items():
        if key.startswith(k):
            return s
    if key in ('arm-band', 'elbow', 'elbow-strap') or key.startswith(('gauntlet', 'wrist')):
        return 'arms'
    return 'lower'


def open_sky(v, n, tree, rays=36, reach=.22, off=.0009):
    """How much of what is over each point is open, by casting rays."""
    k = np.arange(rays) + .5
    r = np.sqrt(k / rays)
    a = k * 2.399963
    disc = np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(1 - r * r)], 1)
    out = np.empty(len(v))
    up = np.where(np.abs(n[:, 1:2]) < .9, [[0, 1, 0]], [[1, 0, 0]])
    t = np.cross(up, n)
    t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-9)
    b = np.cross(n, t)
    for i in range(len(v)):
        o = Vector(v[i] + n[i] * off)
        dirs = disc[:, :1] * t[i] + disc[:, 1:2] * b[i] + disc[:, 2:] * n[i]
        seen = 0.
        for d in dirs:
            hit = tree.ray_cast(o, d, reach)[3]
            seen += 1 if hit is None else (hit / reach)**2 * .5
        out[i] = seen / rays
    return out


def calm(c, tree):
    """Give the flats their own corners, with no wear and no dirt, and with the light a little
    way in from them: a corner that touches what stands on it would darken half the flat.

    Decimation leaves a flat with corners on its bevels alone, and what the
    bevels have would be spread right across it."""
    f, v, n = c['f'], c['v'], c['n']
    a, b, d = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    g = np.cross(b - a, d - a)
    area = np.linalg.norm(g, axis=1)
    g = g / np.maximum(area, 1e-14)[:, None]
    long = np.sqrt(np.maximum(np.maximum(((b - a)**2).sum(1), ((d - b)**2).sum(1)), ((a - d)**2).sum(1)))
    even = np.min([(n[f[:, k]] * g).sum(1) for k in range(3)], axis=0)
    flat = (area / np.maximum(long, 1e-9) > .0021) & (even > .92)
    used = np.zeros(len(v), bool)
    used[f[flat].ravel()] = True
    to = np.cumsum(used) - 1 + len(v)
    pick = np.flatnonzero(used)
    f = f.copy()
    g = f[flat]
    middle = v[g].mean(1).astype(float)
    many = np.zeros(len(v))
    inner = np.zeros((len(v), 3))
    for k in range(3):
        np.add.at(inner, g[:, k], middle)
        np.add.at(many, g[:, k], 1)
    inner = inner[pick] / many[pick][:, None] - v[pick]
    inner = v[pick] + inner * np.minimum(.6, .007 / np.maximum(np.linalg.norm(inner, axis=1), 1e-9))[:, None]
    c['ao'][pick], kept = np.maximum(c['ao'][pick], open_sky(inner, n[pick].astype(float), tree)), c['ao'][pick]
    f[flat] = to[f[flat]]
    for k in ('v', 'n', 'ao', 'w', 'uv', 'fold'):
        c[k] = np.concatenate([c[k], c[k][pick]])
    c['ao'][pick] = kept
    # (what is told as a way to an edge is true on the flat as well)
    c['wear'] = np.concatenate([c['wear'], c['wear'][pick] * c['painted']])
    c['dirt'] = np.concatenate([c['dirt'], c['dirt'][pick] * .15])
    left = np.zeros(len(c['v']), bool)
    left[f.ravel()] = True
    to = np.cumsum(left) - 1
    c['f'] = to[f]
    for k in ('v', 'n', 'wear', 'dirt', 'ao', 'w', 'uv', 'fold'):
        c[k] = c[k][left]


def sleeves(c, chunks):
    """The arms of the cloth by themselves: they go when a tool's own hands are up."""
    arm = c['w'][:, [i for b, i in INDEX.items() if b.split(':')[0] in ('upperArm', 'upperTwist', 'elbow', 'forearm', 'foreTwist')]].sum(1)
    on = arm[c['f']].mean(1) > .5
    f = c['f']
    out = dict(c, s='arms')
    for part, pick in ((out, on), (c, ~on)):
        used = np.zeros(len(arm), bool)
        used[f[pick].ravel()] = True
        to = np.cumsum(used) - 1
        part['f'] = to[f[pick]]
        for k in ('v', 'n', 'wear', 'dirt', 'uv', 'w', 'fold'):
            part[k] = part[k][used]
    chunks.append(out)


def tucked(v):
    """The sleeve drawn in under the gauntlet, which it does not turn quite as far as."""
    s = soma.mirrored(v)
    q = ARM.to(s)
    on = ramp(.378, .398, q[:, 1]) * ramp(-.055, .040, q[:, 1]) * (np.hypot(q[:, 0], q[:, 2]) < .075)
    # and out of sight behind the bellows at the wrist
    q[:, [0, 2]] *= (1 - on * (.20 + .32 * ramp(.480, .512, q[:, 1])))[:, None]
    s = ARM.out(q)
    s[:, 0] *= np.where(v[:, 0] > 0, 1, -1)
    return s.astype(np.float32)


def faced(c):
    """A corner that thinning left with the look of the other side of its sheet is given that
    of the faces about it, where those agree. Lit from behind, it stands out as a patch."""
    v, f = c['v'].astype(float), c['f']
    g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    s = np.stack([sum(np.bincount(f[:, k], g[:, x], len(v)) for k in range(3)) for x in range(3)], 1)
    whole = sum(np.bincount(f[:, k], np.linalg.norm(g, axis=1), len(v)) for k in range(3))
    long = np.linalg.norm(s, axis=1)
    s /= np.maximum(long, 1e-15)[:, None]
    bad = (long > .6 * whole) & ((s * c['n']).sum(1) < .25) & (whole > 1e-9)
    if bad.any():
        c['n'] = np.where(bad[:, None], s, c['n']).astype(np.float32)
    return int(bad.sum())


def pressed(c, over):
    """The cloth held down by what is worn over it: where it stands out through a plate
    or a strap it is laid in under that, and let up again over the next faces."""
    v, n, f = c['v'].astype(float), c['n'].astype(float), c['f']
    need = np.zeros(len(v))
    for o in over:
        lo, hi = o['v'].min(0) - .012, o['v'].max(0) + .012
        near = np.flatnonzero(((v > lo) & (v < hi)).all(1))
        if not len(near):
            continue
        far, more = (.022, .0045) if o['key'].startswith('pauldron') else (.011, .0012)
        tree = BVHTree.FromPolygons(o['v'].tolist(), o['f'].tolist(), all_triangles=True)
        was = need.copy()
        for i in near:
            _, face, _, depth = tree.ray_cast(Vector(v[i] + n[i] * .0004), Vector(-n[i]), far)
            if depth is not None and face.dot(Vector(n[i])) > .15:
                need[i] = max(need[i], depth + more)
        if (need > was).any():
            print('pressed under', o['key'], o['side'], int((need > was).sum()), f'{need.max():.4f}', flush=True)
    # (corners that lie on one another move as one)
    one = np.unique(np.round(v, 6), axis=0, return_inverse=True)[1].ravel()
    e = np.concatenate([one[f[:, [0, 1]]], one[f[:, [1, 2]]], one[f[:, [2, 0]]]])
    e = np.concatenate([e, e[:, ::-1]])
    least = np.zeros(one.max() + 1)
    np.maximum.at(least, one, need)
    wide = least.copy()
    np.maximum.at(wide, e[:, 0], least[e[:, 1]])
    many = np.maximum(np.bincount(e[:, 0], minlength=len(least)), 1)
    d = wide
    for _ in range(3):
        d = np.maximum(.4 * d + .6 * np.bincount(e[:, 0], d[e[:, 1]], len(least)) / many, least)
    c['v'] = (v - n * d[one][:, None]).astype(np.float32)


def unseen(c, gone, tree):
    """Of the faces with dark corners, those that are dark within as well: a wide one may look out between."""
    at = np.flatnonzero(gone)
    if not len(at):
        return gone
    a, b, d = (c['v'][c['f'][at, k]].astype(float) for k in range(3))
    n = np.cross(b - a, d - a)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-14)
    lit = np.zeros(len(at), bool)
    for x, y, z in ((1, 1, 1), (4, 1, 1), (1, 4, 1), (1, 1, 4), (3, 3, .5), (.5, 3, 3), (3, .5, 3)):
        lit |= open_sky((a * x + b * y + d * z) / (x + y + z), n, tree, *((64, .05, .00025) if c['small'] else ())) >= .012
    out = gone.copy()
    out[at[lit]] = False
    return out


def main():
    args = sys.argv[sys.argv.index('--') + 1:]
    folder, detail = args[0], float(args[1]) if len(args) > 1 else .4
    os.makedirs(folder, exist_ok=True)
    t0 = time.time()
    chunks = []
    for module in ('suit', 'helmet', 'torso', 'limbs', 'projector', 'jets'):
        for key, r in make.parts(module, detail=detail):
            v, n, f = r['v'], r['n'], r['f']
            sides = [('left' if r.get('flip') else 'right', slice(None), slice(None))]
            if r.get('mirror'):
                k, m = r['half'], r['first']
                sides = [('right', slice(0, k), slice(0, m)), ('left', slice(k, None), slice(m, None))]
            for side, vs, fs in sides:
                vv, ff = v[vs], f[fs] - (vs.start or 0)
                w = weigh(key, r, r['start'][vs] if 'start' in r else vv, side)
                if key == 'suit':
                    vv = tucked(vv)
                chunks.append(dict(key=key, side=side, v=vv, n=n[vs], f=ff, wear=r['wear'][vs], dirt=r['dirt'][vs], uv=r['uv'][vs] if 'uv' in r else np.tile([[1., 200.]], (len(vv), 1)),
                                   fold=r['fold'][vs] if 'fold' in r else np.zeros((len(vv), 4), np.float32),
                                   w=w, painted=r['material'] in PAINTED and 'small' not in r, m=palette.INDEX[r['material']], s=section(key), small='small' in r))
    print('parts', len(chunks), 'triangles', sum(len(c['f']) for c in chunks), f'{time.time() - t0:.0f}s', flush=True)
    for c in [c for c in chunks if c['key'] == 'suit']:
        pressed(c, [o for o in chunks if o is not c and not o['small'] and o['s'] in ('lower', 'arms', 'upper') and not o['key'].startswith(('helmet', 'hose', 'cable', 'boot'))])
        sleeves(c, chunks)
    for c in chunks:
        # A corner whose faces look every way has no normal left: the shader would divide by it.
        lost = np.linalg.norm(c['n'], axis=1) < .9
        if lost.any():
            g = np.cross(c['v'][c['f'][:, 1]] - c['v'][c['f'][:, 0]], c['v'][c['f'][:, 2]] - c['v'][c['f'][:, 0]])
            g /= np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-14)
            n = c['n'] = c['n'].copy()
            n[lost] = [0, 1, 0]
            for k in range(3):
                on = lost[c['f'][:, k]] & (np.abs(g).sum(1) > .5)
                n[c['f'][on, k]] = g[on]
    split = {}
    for c in chunks:
        if c['painted'] and len(c['f']):
            split[c['key']] = split.get(c['key'], 0) + knocks.knocked(c, KNOCKED.get(c['key'], .4), FRONT.get(c['key']), c['key'] in KNOCKED)
    print('split at worn edges', sum(split.values()), split, f'{time.time() - t0:.0f}s', flush=True)
    print('turned about', sum(faced(c) for c in chunks), 'corners', flush=True)
    base, vs, fs = 0, [], []
    for c in chunks:
        vs.append(c['v'])
        fs.append(c['f'] + base)
        base += len(c['v'])
    allv = np.concatenate(vs)
    tree = BVHTree.FromPolygons(allv.tolist(), np.concatenate(fs).tolist(), all_triangles=True)
    for c in chunks:
        c['ao'] = open_sky(c['v'].astype(float), c['n'].astype(float), tree, *((64, .05, .00025) if c['small'] else ()))
        dark = c['ao'] < .012
        if c['key'] == 'suit':
            # and is not as dark, once it is out, as where it lay
            held = c['w'][:, STILL].max(1) > .985
            # (as at the shoulders, whose shells ride on arms that hang lower than here)
            out, y = np.abs(c['v'][:, 0]), c['v'][:, 1]
            held &= ~((out > .085) & (out < .30) & (y > 1.35))
            # and down the sides, which an arm held up lays bare
            held &= ~((out > .10) & (y > 1.12) & (np.abs(c['n'][:, 0]) > .35))
            c['ao'] = np.maximum(c['ao'], .34 * ~held)
        if c['key'] in UNDER:
            c['ao'] = np.maximum(c['ao'], .16)
            dark[:] = False
        if c['key'] == 'helmet-visor':
            # the pane dips under its lip at the corners: what is dark there would be drawn along the rows
            c['ao'][:] = 1
            dark[:] = False
        if c['painted']:
            # what lies back is not knocked
            c['wear'] = np.clip(c['wear'] - .45 * np.clip(.62 - c['ao'], 0, 1), 0, 1).astype(np.float32)
        gone = dark[c['f']].all(1)
        if c['key'] == 'suit':
            # what a joint may yet uncover is kept
            gone &= held[c['f']].all(1)
            # with a margin: its torn rim may not show past what lies over it
            for _ in range(3):
                shown = np.zeros(len(c['v']), bool)
                shown[c['f'][~gone].ravel()] = True
                gone &= ~shown[c['f']].any(1)
        gone = unseen(c, gone, tree)
        c['f'] = c['f'][~gone]
        used = np.zeros(len(c['v']), bool)
        used[c['f'].ravel()] = True
        to = np.cumsum(used) - 1
        c['f'] = to[c['f']]
        for k in ('v', 'n', 'wear', 'dirt', 'ao', 'w', 'uv', 'fold'):
            c[k] = c[k][used]
        if len(c['f']) and not c['small'] and c['key'] not in ('suit', 'back-pouch', 'thigh-pocket'):
            calm(c, tree)
    print('sky', f'{time.time() - t0:.0f}s', flush=True)
    meta = dict(bones=BONES, jets=jets.nodes(), sections={})
    for name in ('lower', 'arms', 'upper', 'pack'):
        cs = [c for c in chunks if c['s'] == name and len(c['f'])]
        base, idx = 0, []
        for c in cs:
            idx.append(c['f'] + base)
            base += len(c['v'])
        w = np.concatenate([c['w'] for c in cs])
        top = np.argsort(-w, axis=1)[:, :4]
        ww = np.take_along_axis(w, top, 1)
        ww /= ww.sum(1, keepdims=True)
        b = np.floor(ww * 255 + .5).astype(int)
        b[:, 0] += 255 - b.sum(1)
        top[b == 0] = 0
        # openness to the 0..1 the shader multiplies by: half the sky is plenty
        ao = np.clip(np.concatenate([c['ao'] for c in cs]) * 1.25, 0, 1)**.8
        kind = np.stack([np.concatenate([np.full(len(c['v']), c['m']) for c in cs]),
                         np.concatenate([c['wear'] for c in cs]) * 255, np.concatenate([c['dirt'] for c in cs]) * 255, ao * 255], 1)
        put = {
            'position': np.concatenate([c['v'] for c in cs]).astype('<f4'), 'normal': np.concatenate([c['n'] for c in cs]).astype('<f4'),
            'uv': np.concatenate([c['uv'] for c in cs]).astype('<f4'), 'fold': np.concatenate([c['fold'] for c in cs]).astype('<f4'), 'kind': np.clip(np.round(kind), 0, 255).astype('u1'),
            'joints': top.astype('u1'), 'weights': b.astype('u1'), 'index': np.concatenate(idx).astype('<u4'),
        }
        for k, a in put.items():
            a.tofile(os.path.join(folder, f'{name}-{k}.bin'))
        meta['sections'][name] = dict(vertices=len(put['position']), triangles=len(put['index']))
        print(name, meta['sections'][name], flush=True)
    json.dump(meta, open(os.path.join(folder, 'meta.json'), 'w'))
    print('done', f'{time.time() - t0:.0f}s')


main()
