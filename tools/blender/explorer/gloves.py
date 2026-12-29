"""Makes the gloves: blender -b --python gloves.py -- <out dir> [texture size] [triangles of the soft glove]

The mesh with its bones, and the pictures that go round it: colour, the way the
surface leans with its roughness, and what lies in the shade, what is metal and
what is cloth. All of it is read straight off the solids of glove.py.
"""
import inspect, os, sys, time
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy, bmesh
import numpy as np
import field, make, crisp, glove, hand
from field import F, ramp

HAND = glove.HAND
SMALL = F(.92)               # of the size hand.py is drawn in; src/surface/explorer/glove.js has it too
OUT, *REST = sys.argv[sys.argv.index('--') + 1:]
SIZE = int(REST[0]) if REST else 2048
TRIS = int(REST[1]) if len(REST) > 1 else 15000
T0 = time.time()
say = lambda *a: print(f'{time.time() - T0:6.1f}', *a, flush=True)
BOUNDS = ((-.130, -.120, -.232), (.075, .050, .044))


def skin(p, fine=False, stuff=False):
    out = glove.skin(p / SMALL, fine, stuff)
    return (out[0] * SMALL, out[1]) if stuff else out * SMALL


def shared(fn, p, step=60000):
    """A field over many points, a piece of them on each processor."""
    if len(p) <= step:
        return fn(p)
    with ThreadPoolExecutor(14) as pool:
        out = list(pool.map(fn, [p[i:i + step] for i in range(0, len(p), step)]))
    return tuple(np.concatenate(x) for x in zip(*out)) if isinstance(out[0], tuple) else np.concatenate(out)


# The skin ---------------------------------------------------------------------
def soft():
    v, f = field.mesh(skin, *BOUNDS, .0008)
    v = field.settle(skin, v, 2)
    v, f = make.reduce(v, f, TRIS)
    v = shared(lambda p: field.settle(skin, p, 1, .0004), v)
    # the end within the ring is open
    f = f[v[f].mean(1)[:, 2] < glove.END]
    used, back = np.unique(f, return_inverse=True)
    v, f = v[used], back.reshape(-1, 3)
    return dict(v=v, f=f, n=field.normals(skin, v))


# Its pattern ------------------------------------------------------------------
def upward(p):
    """Over nought on the back of the hand and under it on the palm: the pattern is cut where it is nought."""
    p = p / SMALL
    n = field.normals(HAND.flesh, p)
    out = n[:, 1].copy()
    d = np.stack([hand.finger(p, f) for f in HAND.digits])
    i = d.argmin(0)
    for k, f in enumerate(HAND.digits):
        m = (i == k) & (d[k] < .008)
        a, s, _ = f.unrolled(p[m])
        own = ramp(.006, .014, s) if not f.thumb else ramp(.010, .030, s)
        out[m] = out[m] * (1 - own) + np.cos(a * .98) * own
    return out


def pattern(v, f):
    """Two halves, as a glove is cut, laid flat."""
    me = bpy.data.meshes.new('glove')
    me.from_pydata(v.tolist(), [], f.tolist())
    ob = bpy.data.objects.new('glove', me)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    part = (upward(v[f].mean(1).astype(F)) > 0).astype(int)
    # stray faces go with what is about them
    e = {}
    for k in range(3):
        for t, (a, b) in enumerate(zip(f[:, k].tolist(), f[:, (k + 1) % 3].tolist())):
            e.setdefault((min(a, b), max(a, b)), []).append(t)
    pairs = np.array([t for t in e.values() if len(t) == 2])
    for _ in range(8):
        votes = np.zeros((len(f), 2))
        np.add.at(votes, (pairs[:, 0], part[pairs[:, 1]]), 1)
        np.add.at(votes, (pairs[:, 1], part[pairs[:, 0]]), 1)
        part = np.where(votes.max(1) >= 2, votes.argmax(1), part)
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(me)
    bm.faces.ensure_lookup_table()
    for ed in bm.edges:
        t = [x.index for x in ed.link_faces]
        ed.seam = len(t) == 2 and bool(part[t[0]] != part[t[1]])
    for x in bm.faces:
        x.select = True
    bmesh.update_edit_mesh(me)
    bpy.context.tool_settings.mesh_select_mode = (False, False, True)
    me.uv_layers.new(name='uv')
    bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0)
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin=.004, margin_method='FRACTION', shape_method='CONCAVE', rotate_method='ANY')
    bpy.ops.object.mode_set(mode='OBJECT')
    out = np.empty(len(f) * 6, F)
    me.uv_layers[0].data.foreach_get('uv', out)
    return out.reshape(-1, 3, 2)


# What it is made of -------------------------------------------------------------
col = lambda *c: np.array(c, F)
def mixed(a, b, t):
    return a + (b - a) * t[:, None]


def worn(p):
    return glove.noise(p[:, 0] * 45, p[:, 1] * 45, p[:, 2] * 45) * .6 + glove.noise(p[:, 0] * 150, p[:, 1] * 150, p[:, 2] * 150) * .4


def stuff(p):
    """Colour, roughness, metal, cloth, and how much of the light a fold keeps."""
    _, m = skin(p, True, True)
    w = worn(p)
    fold = m[:, glove.FOLD]
    # the weave, a little darker where it is pressed along a seam
    # each thread is light along its top and dark where it goes under the next
    c = np.tile(col(.056, .0625, .0675), (len(p), 1)) * (1 + .08 * w)[:, None] * (.42 + .92 * m[:, glove.WOVE])[:, None]
    rough, cloth = np.full(len(p), .86, F), np.ones(len(p), F)
    k = m[:, glove.BOND]
    c = c * (1 - .20 * k)[:, None]
    cloth, rough = cloth * (1 - .55 * k), rough - .08 * k
    for key, colour, r, vary in ((glove.GRIP, (.026, .028, .030), .74, .08), (glove.UNDER, (.0330, .0365, .0400), .82, .04), (glove.SHIELD, (.0140, .0155, .0170), .80, .03), (glove.BAND, (.024, .056, .066), .46, .06),
                                 (glove.PAD, (.0200, .0225, .0250), .34, .04), (glove.TRACE, (.135, .150, .155), .40, .05)):
        k = m[:, key]
        c = mixed(c, col(*colour)[None] * (1 + vary * 1.6 * w)[:, None], k)
        rough, cloth = rough * (1 - k) + (r + vary * w) * k, cloth * (1 - k)
    metal = m[:, glove.TRACE] * .8
    c = c * (1 + .16 * ramp(.2, 1.2, fold) - .42 * ramp(-.10, -1.1, fold))[:, None]
    return np.clip(c, .004, 1), rough, metal, cloth, ramp(.2, -1.4, fold) * .35


def everything(p):
    return glove.shell(p / SMALL) * SMALL


class Grid:
    """A field looked up instead of worked out, where near enough will do."""

    def __init__(self, fn, lo, hi, h=.0011):
        self.lo, self.h = np.array(lo, F), F(h)
        self.n = np.ceil((np.array(hi) - np.array(lo)) / h).astype(int) + 1
        p = np.stack(np.meshgrid(*[np.arange(k) for k in self.n], indexing='ij'), -1).reshape(-1, 3).astype(F) * self.h + self.lo
        self.d = shared(fn, p).reshape(self.n)

    def __call__(self, p):
        q = np.clip((p - self.lo) / self.h, 0, self.n - 1.001)
        i = q.astype(np.int64)
        u, v, w = (q - i).astype(F).T
        i, j, k = i.T
        d = self.d
        c = lambda a, b: d[i + a, j + b, k] * (1 - w) + d[i + a, j + b, k + 1] * w
        return (c(0, 0) * (1 - v) + c(0, 1) * v) * (1 - u) + (c(1, 0) * (1 - v) + c(1, 1) * v) * u


ALL = None
def shade(p, n):
    """How much of the sky the solids leave to a place."""
    t = np.where(np.abs(n[:, [1]]) < .9, field.V(0, 1, 0), field.V(1, 0, 0))
    u = np.cross(n, t); u /= np.linalg.norm(u, axis=1, keepdims=True)
    w = np.cross(n, u)
    everything = ALL
    out, total = np.zeros(len(p), F), 0
    for tilt, count, weight in ((0, 1, 1.), (.75, 5, .72), (1.2, 6, .34)):
        for k in range(count):
            a = 2 * np.pi * (k + tilt) / count
            way = (n * F(np.cos(tilt)) + (u * F(np.cos(a)) + w * F(np.sin(a))) * F(np.sin(tilt))).astype(F)
            open_ = np.ones(len(p), F)
            for r in (.0012, .0034, .008, .017):
                open_ = np.minimum(open_, np.clip(.12 + 1.25 * everything(p + n * F(.0002) + way * F(r)) / F(r * (.35 + .65 * np.cos(tilt))), 0, 1))
            out += open_ * F(weight)
            total += weight
    return out / F(total)


# Baking -------------------------------------------------------------------------
def rastered(uv, size):
    """Which face is at each texel, and where on it."""
    face, where = np.full((size, size), -1, np.int32), np.zeros((size, size, 2), F)
    q = uv * size - .5
    for t in range(len(uv)):
        a, b, c = q[t]
        d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(d) < 1e-9:
            continue
        x0, y0 = np.maximum(np.floor(q[t].min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(q[t].max(0)).astype(int), size - 1)
        X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        s = ((X - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (Y - a[1])) / d
        r = ((b[0] - a[0]) * (Y - a[1]) - (X - a[0]) * (b[1] - a[1])) / d
        e = 1e-4
        m = (s >= -e) & (r >= -e) & (s + r <= 1 + e)
        face[Y[m], X[m]] = t
        where[Y[m], X[m], 0], where[Y[m], X[m], 1] = s[m], r[m]
    return face, where


def bake(v, n, f, uv):
    global ALL
    ALL = Grid(everything, *BOUNDS)
    face, where = rastered(uv, SIZE)
    on = face >= 0
    say('covered', round(on.mean(), 3), 'mm a texel', round(1000 * np.sqrt(crisp.faces(v, f)[1].sum() / 2 / on.sum()), 3))
    t = face[on]
    s, r = where[on].T
    a, b, c = v[f[t, 0]], v[f[t, 1]], v[f[t, 2]]
    p = (a + (b - a) * s[:, None] + (c - a) * r[:, None]).astype(F)
    N = n[f[t, 0]] * (1 - s - r)[:, None] + n[f[t, 1]] * s[:, None] + n[f[t, 2]] * r[:, None]
    N = (N / np.linalg.norm(N, axis=1, keepdims=True)).astype(F)
    fine = lambda x: skin(x, True)
    def onto(i):
        x, y = p[i], N[i]
        for _ in range(3):
            x = x - y * np.clip(fine(x), -.0011, .0011)[:, None]
        g = grad(fine, x)
        bad = (g * y).sum(1) < .15
        g[bad] = y[bad]
        return (g, *stuff(x), shade(x, y))
    lean, colour, rough, metal, cloth, kept, lies = shared(onto, np.arange(len(p)), 30000)
    lies = np.clip(lies * 1.12, 0, 1) * (1 - kept)
    say('baked')
    # the frame the shader makes of the slopes of u and v
    e1, e2 = b - a, c - a
    d1, d2 = uv[t, 1] - uv[t, 0], uv[t, 2] - uv[t, 0]
    p2, p1 = np.cross(e2, N), np.cross(N, e1)
    det = (e1 * p2).sum(1, keepdims=True)
    T = (p2 * d1[:, :1] + p1 * d2[:, :1]) / det
    B = (p2 * d1[:, 1:] + p1 * d2[:, 1:]) / det
    k = 1 / np.sqrt(np.maximum((T * T).sum(1), (B * B).sum(1)))[:, None]
    T, B = T * k, B * k
    tt, bb, tb = (T * T).sum(1), (B * B).sum(1), (T * B).sum(1)
    nt, nb = (lean * T).sum(1), (lean * B).sum(1)
    dd = np.maximum(tt * bb - tb * tb, 1e-9)
    x, y, z = (nt * bb - nb * tb) / dd, (nb * tt - nt * tb) / dd, (lean * N).sum(1)
    L = np.sqrt(x * x + y * y + z * z)
    page = np.zeros((SIZE, SIZE, 9), F)
    page[on] = np.stack([np.sqrt(colour[:, 0]), np.sqrt(colour[:, 1]), np.sqrt(colour[:, 2]), x / L * .5 + .5, y / L * .5 + .5, rough, lies, metal, cloth], 1)
    # spread past the edges, so that the smaller pictures of it stay clean
    done = on.copy()
    for _ in range(14):
        add, cnt = np.zeros_like(page), np.zeros((SIZE, SIZE), F)
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            m = np.roll(done, (dy, dx), (0, 1))
            add += np.roll(page, (dy, dx), (0, 1)) * m[..., None]
            cnt += m
        new = ~done & (cnt > 0)
        page[new] = add[new] / cnt[new][:, None]
        done |= new
    rest = ~done
    page[rest] = page[on].mean(0)
    page[rest, 3:5] = .5
    return page


def grad(fn, p, h=.00016):
    """Four looks instead of six."""
    k = np.array([[1, -1, -1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1]], F)
    g = sum(e[None] * fn(p + e * F(h))[:, None] for e in k)
    return (g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-12)).astype(F)


TURNS = .0220               # where the game turns the hand on the forearm


# Its bones ------------------------------------------------------------------------
def weights(v, f):
    """The palm, then for each digit three bones each after a half-turned one at its joint, and the forearm."""
    n, ends = len(v), v[:, 2]
    v = v / SMALL
    d = np.stack([hand.finger(v, x) for x in HAND.digits])
    least = d.min(0)
    W, had = np.zeros((n, 33), F), np.zeros(n, F)
    for k, x in enumerate(HAND.digits):
        # a digit moves what lies on it, less what is a little way off, and of two the nearer more
        reach = .0130 if x.thumb else .0085
        share = ramp(reach, .0012, d[k]) * np.exp(-(d[k] - least) / F(.0016))
        w = np.zeros((n, 33), F)
        w[:, 0] = 1
        for j in range(3):
            at, turn = x.at[j].astype(F), x.turn[j]
            before = x.turn[j - 1] if j else (np.eye(3) if not x.thumb else x.turn[0])
            y = -(before[:, 2] + turn[:, 2]); y /= np.linalg.norm(y)
            s = (v - at) @ y.astype(F)
            up = (v - at) @ ((before[:, 1] + turn[:, 1]) / 2).astype(F)
            # the back is drawn from further than the crease below
            half = F(x.wide[j])
            reach = half * np.interp(up / half, [-1, 0, 1], [.55, .85, 1.25]).astype(F) * (1.2 if j == 0 else 1.)
            if x.thumb and j == 0:
                # its first bone lies in the palm: what is about its foot comes with it by degrees
                s, reach = s - F(.0100), np.full(n, .0200, F)
            t = np.clip(s / reach, -1, 1)
            soft_ = lambda a: a * a * (3 - 2 * a)
            after, mid = soft_(np.clip(t, 0, 1)), 1 - soft_(np.abs(t))
            b = 1 + k * 6 + j * 2
            w = w * (1 - after - mid)[:, None]
            w[:, b] += mid
            w[:, b + 1] += after
        W += w * share[:, None]
        had += share
    over = np.maximum(had, 1)
    W /= over[:, None]
    W[:, 0] += np.maximum(1 - had, 0)
    # smoothed along the skin, so that what lies between two fingers follows both
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    e = np.unique(np.sort(e, 1), axis=0)
    deg = np.bincount(e.ravel(), minlength=n).astype(F)
    # (more of it where the thumb leaves the palm, and none along a finger's own joints)
    x = HAND.thumb
    loose = ramp(.052, .036, np.linalg.norm(v - (x.at[0] + x.at[1]).astype(F) / 2, axis=1))
    for i in range(22):
        add = np.zeros_like(W)
        np.add.at(add, e[:, 0], W[e[:, 1]])
        np.add.at(add, e[:, 1], W[e[:, 0]])
        k = (F(.5) if i < 4 else F(.5) * loose[:, None])
        W = W * (1 - k) + add / np.maximum(deg, 1)[:, None] * k
    # and the sleeve, which the forearm has the end of: half the turn at the wrist
    t = np.clip((ends - F(TURNS)) / F(.0130), -1, 1)
    ease = lambda a: a * a * (3 - 2 * a)
    arm, mid = ease(np.clip(t, 0, 1)), 1 - ease(np.abs(t))
    W *= (1 - arm - mid)[:, None]
    W[:, 31] += mid
    W[:, 32] += arm
    top = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, top, 1)
    return top, w / w.sum(1, keepdims=True)


if __name__ == '__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(make.CACHE, exist_ok=True)
    text = [open(m.__file__, encoding='utf8').read() for m in (hand, glove)]
    r = crisp.kept('glove-skin', soft, *text, str(TRIS), str(SMALL), inspect.getsource(soft))
    v, f, n = r['v'].astype(F), r['f'], r['n']
    say('skin', len(f))
    uv = pattern(v, f)
    uv = np.stack([uv[..., 0], 1 - uv[..., 1]], -1).astype(F)
    J, W = weights(v, f)
    write = lambda name, a, kind: open(os.path.join(OUT, name + '.bin'), 'wb').write(np.ascontiguousarray(a, kind).tobytes())
    if not os.environ.get('KEEP'):        # the pictures as they were, when only the bones change
        write('page', np.clip(bake(v, n, f, uv), 0, 1) * 255 + .5, np.uint8)
    # one point for each corner of the pattern it is
    key = np.concatenate([f.reshape(-1, 1).astype(np.int64), np.round(uv.reshape(-1, 2) * 65536).astype(np.int64)], 1)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    src = f.reshape(-1)[first]
    whole = np.floor(W[src] * 255 + 1e-4)
    whole[:, 0] += 255 - whole.sum(1)
    for name, a, kind in (('index', back, np.uint32), ('position', v[src], F), ('normal', n[src], F), ('uv', uv.reshape(-1, 2)[first], F), ('joints', J[src], np.uint8), ('weights', whole, np.uint8)):
        write(name, a, kind)
    say('done', len(f), 'faces', len(src), 'points')
