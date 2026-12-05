"""Flight-deck sidewall lining, from the deck plinth up to the glazing sill.

Game metres, starboard side described and mirrored: +Y up, -Z forward. The
wall is three raked faces - a kick panel, an equipment band and a padded band
that leans out to meet the sill - broken into bays by pressed frames. Along
the break between kick panel and equipment band runs a wiring duct with a
padded top and a deck-wash light under its lip.
"""
import math

from mathutils import Vector

from .common import sharp_by_angle

Z_FWD, Z_AFT = -9.95, -4.88
SILL = [(-9.95, 2.97, 1.72), (-8.50, 3.18, 1.84), (-6.60, 3.28, 1.90), (-4.88, 3.58, 2.10)]
FRAMES = (-9.50, -8.40, -7.20, -5.90)
FRAME_W = 0.056
KNEE = [(1.92, 0.82), (2.04, 1.24), (2.24, 1.68)]


def sill_at(z):
    for (za, wa, ha), (zb, wb, hb) in zip(SILL, SILL[1:]):
        if z <= zb:
            t = max(0.0, (z - za) / (zb - za))
            return wa + (wb - wa) * t, ha + (hb - ha) * t
    return SILL[-1][1], SILL[-1][2]


def knees(z):
    w, h = sill_at(z)
    return [Vector(p) for p in KNEE] + [Vector((w - 0.16, h - 0.04))]


def _normal(a, b):
    d = (b - a).normalized()
    return Vector((-d.y, d.x))


def wall(z, t, off=0.0):
    """Point on the starboard wall: t in 0..3 runs up the three faces, off is proud of it."""
    p = knees(z)
    i = min(2, max(0, int(math.floor(t))))
    f = t - i
    q = p[i].lerp(p[i + 1], f)
    if off:
        n = _normal(p[i], p[i + 1])
        if f < 1e-6 and i > 0:
            m = (n + _normal(p[i - 1], p[i])).normalized()
            n = m / max(0.5, m.dot(n))
        elif f > 1 - 1e-6 and i < 2:
            m = (n + _normal(p[i + 1], p[i + 2])).normalized()
            n = m / max(0.5, m.dot(n))
        q = q + n * off
    return q


def _soft(o, angle=30):
    """Smooth across a face's own triangles, hard at its chamfers: a ruled face must not show its diagonals."""
    for f in o.data.polygons:
        f.use_smooth = True
    sharp_by_angle(o, angle)
    return o


def _g(s, q, z):
    return (s * q.x, q.y, z)


def _zs(z0, z1, step=0.22):
    n = max(1, round(abs(z1 - z0) / step))
    return [z0 + (z1 - z0) * i / n for i in range(n + 1)]


def _face_len(z, i):
    p = knees(z)
    return (p[i + 1] - p[i]).length


def slab(k, s, key, z0, z1, t0, t1, h, name, bevel=0.008, base=0.0):
    """A raised tile lying on one wall face: flat top, chamfered edges."""
    i = min(2, int(math.floor(t0 + 1e-6)))
    zc = (z0 + z1) / 2
    dt = bevel / _face_len(zc, i)
    zs = _zs(z0, z1)
    zi = _zs(z0 + bevel, z1 - bevel, 0.22)
    if len(zi) != len(zs):
        zi = [z0 + bevel + (z1 - z0 - 2 * bevel) * j / (len(zs) - 1) for j in range(len(zs))]
    q = []
    for j in range(len(zs) - 1):
        a0, a1 = zs[j], zs[j + 1]
        b0, b1 = zi[j], zi[j + 1]
        top = [_g(s, wall(b0, t0 + dt, h), b0), _g(s, wall(b0, t1 - dt, h), b0),
               _g(s, wall(b1, t1 - dt, h), b1), _g(s, wall(b1, t0 + dt, h), b1)]
        q.append(top)
        q.append([_g(s, wall(a0, t0, base), a0), top[0], top[3], _g(s, wall(a1, t0, base), a1)])
        q.append([_g(s, wall(a0, t1, base), a0), top[1], top[2], _g(s, wall(a1, t1, base), a1)])
    for za, zb in ((zs[0], zi[0]), (zs[-1], zi[-1])):
        q.append([_g(s, wall(za, t0, base), za), _g(s, wall(za, t1, base), za),
                  _g(s, wall(zb, t1 - dt, h), zb), _g(s, wall(zb, t0 + dt, h), zb)])
    return _soft(k.quads(key, q, toward=(0, 1.7, zc), name=name))


def backing(k, s):
    """The closed liner behind everything: what shows in the shadow gaps."""
    zs = _zs(Z_FWD, Z_AFT, 0.25)
    for i, key in enumerate(('panelDark', 'panelDark', 'rubber')):
        q = [[_g(s, wall(a, i), a), _g(s, wall(a, i + 1), a), _g(s, wall(b, i + 1), b), _g(s, wall(b, i), b)]
             for a, b in zip(zs, zs[1:])]
        _soft(k.quads(key, q, toward=(0, 2, -8), name='flight-sidewall'))


def frame(k, s, z):
    """Pressed frame from the plinth up into the sill: flat cap, raked flanks, a fastener each face."""
    half, cap, h = FRAME_W / 2, FRAME_W / 2 - 0.014, 0.030
    ts = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0]
    q = []
    for ta, tb in zip(ts, ts[1:]):
        for z0, o0, z1, o1 in ((z - half, 0.0, z - cap, h), (z - cap, h, z + cap, h), (z + cap, h, z + half, 0.0)):
            q.append([_g(s, wall(z, ta, o0), z0), _g(s, wall(z, ta, o1), z1),
                      _g(s, wall(z, tb, o1), z1), _g(s, wall(z, tb, o0), z0)])
    k.quads('trim', q, toward=(0, 1.7, z), name='sidewall-frame')
    for t in (0.5, 1.22, 1.86, 2.5):
        p = wall(z, t, h)
        n = wall(z, t, h + 1.0) - p
        k.rev('metalDark', [(0.0075, -0.002), (0.0075, 0.0018), (0.0048, 0.0032), (0.0, 0.0032)],
              _g(s, p, z), (s * n.x, n.y, 0), 8, name='sidewall-frame-screw')


def duct(k, s):
    """Wiring duct at the knee: a rail proud of the wall with a padded top and a light under its lip."""
    body = [(2.030, 1.150), (1.978, 1.163), (1.956, 1.186), (1.951, 1.236), (1.964, 1.262), (2.062, 1.276)]
    pad = [(1.968, 1.2625), (1.966, 1.279), (1.990, 1.2865), (2.040, 1.2905), (2.056, 1.2880), (2.060, 1.2760)]
    zs = _zs(Z_FWD + 0.01, Z_AFT - 0.01, 0.30)
    for key, prof, name in (('trim', body, 'sidewall-duct'), ('cushion', pad, 'sidewall-duct-pad')):
        q = [[(s * a[0], a[1], z0), (s * b[0], b[1], z0), (s * b[0], b[1], z1), (s * a[0], a[1], z1)]
             for a, b in zip(prof, prof[1:]) for z0, z1 in zip(zs, zs[1:])]
        for z in (zs[0], zs[-1]):
            q += [[(s * prof[i][0], prof[i][1], z) for i in idx] for idx in ((0, 1, 2, 5), (2, 3, 4, 5))]
        cy = sum(p[1] for p in prof) / len(prof)
        cx = sum(p[0] for p in prof) / len(prof) + 0.04
        _soft(k.quads(key, q, away=(s * cx, cy, -7.4), name=name), 24)
    # Deck-wash light in the underside, broken at each frame.
    edges = [Z_FWD] + list(FRAMES) + [Z_AFT]
    for a, b in zip(edges, edges[1:]):
        z0, z1 = a + FRAME_W / 2 + 0.05, b - FRAME_W / 2 - 0.05
        k.quads('lampGuide', [[(s * 1.990, 1.1575, z0), (s * 2.018, 1.1505, z0),
                               (s * 2.018, 1.1505, z1), (s * 1.990, 1.1575, z1)]],
                toward=(s * 1.9, 0.6, (z0 + z1) / 2), name='sidewall-wash-light')
    # Cover-plate joints and their screws along the duct face.
    for z in [e + d for e in FRAMES for d in (-0.30, 0.30)]:
        k.box('rubber', (0.004, 0.050, 0.003), (s * 1.9520, 1.211, z), bevel=0.0, name='duct-joint')
        for dz in (-0.022, 0.022):
            k.rev('metalDark', [(0.0045, 0.0), (0.0045, 0.0012), (0.0, 0.0018)], (s * 1.9530, 1.211, z + dz),
                  (-s, 0.1, 0), 8, name='duct-screw')


def kick_bay(k, s, z0, z1):
    """Kick panel tile with a return-air grille let into it."""
    slab(k, s, 'panelDark', z0, z1, 0.06, 0.74, 0.010, 'sidewall-kick-panel', bevel=0.010)
    zc, span = (z0 + z1) / 2, min(0.62, (z1 - z0) - 0.24)
    if span < 0.2:
        return
    a, b = wall(zc, 0.22, 0.010), wall(zc, 0.58, 0.010)
    k.quads('rubber', [[_g(s, wall(zc, 0.19, 0.0106), zc - span / 2), _g(s, wall(zc, 0.61, 0.0106), zc - span / 2),
                        _g(s, wall(zc, 0.61, 0.0106), zc + span / 2), _g(s, wall(zc, 0.19, 0.0106), zc + span / 2)]],
            toward=(0, 1.7, zc), name='sidewall-grille-well')
    n = _normal(*knees(zc)[:2])
    for i in range(7):
        p = a.lerp(b, i / 6) + n * 0.004
        k.box('metalDark', (0.012, 0.007, span), (s * p.x, p.y, zc), bevel=0.0,
              rot=None, name='sidewall-grille-slat')
    for t, key, th in ((0.18, 'trim', 0.006), (0.62, 'trim', 0.006)):
        p = wall(zc, t, 0.013)
        k.box(key, (0.010, 0.012, span + 0.03), (s * p.x, p.y, zc), bevel=0.002, name='sidewall-grille-rim')


def equipment_bay(k, s, z0, z1):
    """Removable access panel on the equipment band: quarter-turn fasteners and a finger pull."""
    slab(k, s, 'panelGrey', z0, z1, 1.14, 1.93, 0.009, 'sidewall-access-panel', bevel=0.007)
    for z in (z0 + 0.045, z1 - 0.045):
        for t in (1.22, 1.85):
            p = wall(z, t, 0.009)
            n = wall(z, t, 1.009) - p
            k.rev('metal', [(0.0085, 0.0), (0.0085, 0.0014), (0.006, 0.0026), (0.0, 0.0026)],
                  _g(s, p, z), (s * n.x, n.y, 0), 12, name='sidewall-quarter-turn')
            k.box('rubber', (0.0020, 0.0100, 0.0020), _g(s, p + n * 0.0027, z), bevel=0.0, name='quarter-turn-slot')


def padded_bay(k, s, z0, z1):
    """Two quilted pads with a welt between them, leaning out to the sill."""
    for ta, tb in ((2.035, 2.47), (2.50, 2.955)):
        slab(k, s, 'cushion', z0, z1, ta, tb, 0.020, 'sidewall-pad', bevel=0.016, base=0.002)


def extinguisher(k, s, z):
    """Agent bottle in a quick-release bracket on the equipment band."""
    p = wall(z, 1.55, 0.062)
    up = (wall(z, 2.0) - wall(z, 1.0)).normalized()
    n = _normal(wall(z, 1.0), wall(z, 2.0))
    axis = (s * up.x, up.y, 0)
    base = p - up * 0.15
    k.rev('crateOrange', [(0.0, 0.0), (0.040, 0.0), (0.050, 0.010), (0.050, 0.205), (0.044, 0.232), (0.022, 0.250),
                     (0.019, 0.268), (0.0, 0.268)], _g(s, base, z), axis, 28, name='extinguisher-bottle')
    k.rev('metalDark', [(0.0, 0.268), (0.021, 0.268), (0.021, 0.292), (0.012, 0.300), (0.0, 0.300)],
          _g(s, base, z), axis, 16, name='extinguisher-valve')
    lever = base + up * 0.296 + n * 0.004
    k.box('metalDark', (0.014, 0.008, 0.076), (s * lever.x, lever.y, z + 0.030), bevel=0.002, name='extinguisher-lever')
    k.box('paintYellow', (0.003, 0.016, 0.016), (s * (lever.x + n.x * 0.012), lever.y + n.y * 0.012, z + 0.012),
          bevel=0.001, name='extinguisher-pin')
    for f in (0.045, 0.185):
        c = base + up * f
        k.rev('metal', [(0.0508, -0.011), (0.0528, -0.011), (0.0528, 0.011), (0.0508, 0.011)],
              _g(s, c, z), axis, 28, name='extinguisher-band')
        foot = c - n * 0.040
        k.box('metalDark', (0.034, 0.022, 0.064), _g(s, foot, z), bevel=0.003, name='extinguisher-bracket')
    cup = base - up * 0.006
    k.rev('metalDark', [(0.0, -0.004), (0.054, -0.004), (0.054, 0.016), (0.051, 0.016), (0.051, 0.0), (0.0, 0.0)],
          _g(s, cup, z), axis, 28, name='extinguisher-cup')


def mask_box(k, s, z):
    """Quick-don oxygen mask stowage: a shallow box with a split lid and a pull tab."""
    p = wall(z, 1.56, 0.0)
    up = (wall(z, 2.0) - wall(z, 1.0)).normalized()
    n = _normal(wall(z, 1.0), wall(z, 2.0))
    ang = math.atan2(up.x, up.y)
    from mathutils import Matrix
    rot = Matrix.Rotation(-s * ang, 3, 'Z')
    c = p + n * 0.034
    k.box('panelDark', (0.068, 0.200, 0.250), _g(s, c, z), bevel=0.010, rot=rot, name='mask-box')
    for dz in (-0.0615, 0.0615):
        d = p + n * 0.070
        k.box('trim', (0.006, 0.176, 0.112), (s * d.x, d.y, z + dz), bevel=0.003, rot=rot, name='mask-box-lid')
    tab = p + n * 0.075 - up * 0.052
    k.box('paintYellow', (0.004, 0.040, 0.030), _g(s, tab, z), bevel=0.0015, rot=rot, name='mask-pull-tab')
    lab = p + n * 0.0732 + up * 0.058
    k.label('OXY MASK', 0.013, _g(s, lab, z), (0, 0, s), (s * up.x, up.y, 0), 'decalLight')


def map_light(k, s, z):
    """Gooseneck chart light standing off the duct."""
    foot = Vector((1.975, 1.289))
    k.rev('metalDark', [(0.0, 0.0), (0.017, 0.0), (0.017, 0.006), (0.010, 0.012), (0.0, 0.012)],
          (s * foot.x, foot.y, z), (0, 1, 0), 16, name='map-light-foot')
    pts = [(s * foot.x, foot.y + 0.010, z), (s * foot.x, foot.y + 0.10, z), (s * (foot.x - 0.02), foot.y + 0.19, z - 0.02),
           (s * (foot.x - 0.09), foot.y + 0.245, z - 0.07), (s * (foot.x - 0.15), foot.y + 0.235, z - 0.11)]
    from .cockpit_avionics import smooth_path
    k.tube('rubber', smooth_path(pts, 4), 0.0058, 10, 'map-light-neck')
    head = Vector(pts[-1])
    aim = (Vector(pts[-1]) - Vector(pts[-2])).normalized()
    k.rev('metalDark', [(0.0, -0.012), (0.009, -0.012), (0.013, 0.0), (0.016, 0.034), (0.014, 0.036), (0.0, 0.036)],
          tuple(head), tuple(aim), 16, name='map-light-head')
    k.rev('lampWarm', [(0.0, 0.0362), (0.012, 0.0362), (0.0, 0.0372)], tuple(head), tuple(aim), 12, name='map-light-lens')


def grab_rail(k, s, z0=-5.28, z1=-5.98, t=2.40):
    """Boarding hand-hold at the head of the stair, on two bosses through the padding."""
    from .cockpit_avionics import smooth_path
    pts = [wall(z0, t, 0.020), wall(z0, t, 0.066), wall(z1, t, 0.066), wall(z1, t, 0.020)]
    zs = [z0, z0 - 0.022, z1 + 0.022, z1]
    k.tube('metal', smooth_path([_g(s, p, z) for p, z in zip(pts, zs)], 4), 0.013, 14, 'sidewall-grab-rail')
    for z in (z0, z1):
        p = wall(z, t, 0.018)
        n = wall(z, t, 1.018) - p
        k.rev('metalDark', [(0.0, 0.0), (0.027, 0.0), (0.027, 0.005), (0.018, 0.012), (0.0, 0.012)],
              _g(s, p, z), (s * n.x, n.y, 0), 18, name='grab-rail-boss')


def build(k, s):
    backing(k, s)
    duct(k, s)
    for z in FRAMES:
        frame(k, s, z)
    edges = [Z_FWD] + list(FRAMES) + [Z_AFT]
    gap = FRAME_W / 2 + 0.012
    for a, b in zip(edges, edges[1:]):
        z0 = a + (gap if a != Z_FWD else 0.014)
        z1 = b - (gap if b != Z_AFT else 0.014)
        kick_bay(k, s, z0, z1)
        equipment_bay(k, s, z0, z1)
        padded_bay(k, s, z0, z1)
    extinguisher(k, s, -5.38)
    mask_box(k, s, -7.80)
    map_light(k, s, -8.05)
    grab_rail(k, s)
