"""The bow bay under the windscreen: what lies between the flight desk and the
glass. The deck is open there. A survey telescope runs forward on the
centreline to its socket in the bow bulkhead, a service walk either side of it
stands a step below the flight deck, and the deck pans outboard fall away to
the lower edge of the quarter lights so the ground stays in view.

Everything keeps under the pilot's sight line to the windscreen toe (11 degrees
down from the eye at y 2.54, z -7.42).

Game metres: +Y up, -Z forward.
"""
import math

from mathutils import Matrix, Vector

from . import habitation
from .cockpit_avionics import Face, cable, cap_screw, p_clip, pitch, slab

BACK, END = -9.62, -12.64
FLOOR = 0.60
EDGE = 1.35                     # inboard edge of the deck pans
COOL = (0.70, 0.86, 1.0)
WARM = (1.0, 0.74, 0.48)
FALL = -10.9                    # degrees the pans and the telescope fall toward the bow
# Head of the bow bulkhead, where the shelf to the windscreen toe begins (cockpit_shell.foredeck_shelf).
HEAD = [(0.0, 1.31), (0.91, 1.09), (EDGE, 0.91)]
DECK = 1.055


def _t(z):
    return (z - BACK) / (END - BACK)


def edge_y(z):
    return 1.56 + (0.98 - 1.56) * _t(z)


def tube_top(z):
    return 1.70 + (1.22 - 1.70) * _t(z)


def _head(x):
    x = abs(x)
    for (a, ya), (b, yb) in zip(HEAD, HEAD[1:]):
        if x <= b:
            return ya + (yb - ya) * (x - a) / (b - a)
    return HEAD[-1][1]


def telescope(k):
    """The survey instrument: a cased optical tube in clamped lengths on saddles."""
    def ring(z, grow=0.0, z_at=None):
        t = _t(z)
        w, h = 0.265 - 0.045 * t + grow, 0.400 - 0.040 * t + 2 * grow
        top, z = tube_top(z) + grow, z if z_at is None else z_at
        c = 0.36 * w
        return [(-w + c, top, z), (w - c, top, z), (w, top - 0.30 * h, z), (w, top - 0.70 * h, z), (w - c, top - h, z),
                (-w + c, top - h, z), (-w, top - 0.70 * h, z), (-w, top - 0.30 * h, z)]

    joints = [BACK + 0.06, -10.22, -10.80, -11.38, -11.92, -12.38, END + 0.02]
    for i, (a, b) in enumerate(zip(joints, joints[1:])):
        a, b = a - 0.028, b + 0.028
        slab(k, 'panelGrey' if i % 2 else 'wallPanel', [ring(a), ring(b)], 0.010, 'telescope-case')
        slab(k, 'rubber', [ring(a + 0.05, -0.014), ring(b - 0.05, -0.014)], 0.0, 'telescope-liner')
        # access cover and its catches on the crown of each length
        z = (a + b) / 2
        F = Face((0, tube_top(z), z), pitch(-90 - 9.0))
        size = (0.215, (a - b) - 0.12, 0.010)
        k.box('panelDark', size, F.p(0, 0, 0.004), rot=F.R, bevel=0.004, name='telescope-cover')
        for x in (-0.092, 0.092):
            for y in (-size[1] / 2 + 0.018, size[1] / 2 - 0.018):
                cap_screw(k, F.p(x, y, 0.009), F.v(0, 0, 1), 0.006)
        if i == 2:
            for j in range(9):
                k.box('metalDark', (0.150, 0.007, 0.010), F.p(0, -0.120 + 0.030 * j, 0.011), rot=F.R @ pitch(28), bevel=0, name='telescope-louvre')
        else:
            k.box('metal', (0.070, 0.016, 0.008), F.p(0, -size[1] / 2 + 0.045, 0.012), rot=F.R, bevel=0.003, seg=1, name='telescope-catch')
        if i in (0, 3):
            k.label('SURVEY OPTIC  A%d' % (i // 3 + 1), 0.019, F.p(0, 0.050, 0.0100), F.v(1), F.v(0, 1), 'decalLight')
    for i, z in enumerate(joints[1:-1]):
        slab(k, 'metalDark', [ring(z + 0.036, 0.010), ring(z + 0.030, 0.016), ring(z - 0.030, 0.016), ring(z - 0.036, 0.010)], 0.0, 'telescope-clamp')
        if i in (1, 3):
            slab(k, 'accent', [ring(z + 0.009, 0.0185), ring(z - 0.009, 0.0185)], 0.0, 'clamp-band')
        for s in (-1, 1):
            w = 0.265 - 0.045 * _t(z) + 0.016
            at = Vector((s * w, tube_top(z) - 0.20, z))
            k.box('metal', (0.020, 0.050, 0.044), at, bevel=0.004, seg=1, name='clamp-lug')
            k.bolt(at + Vector((0, 0.026, 0)), (0, 1, 0), 0.008)
        if i % 2 == 0:
            foot = tube_top(z) - 0.40
            slab(k, 'metalDark', [[(x * f, y, z + dz) for x, dz in ((-0.20, 0.05), (0.20, 0.05), (0.20, -0.05), (-0.20, -0.05))]
                                  for y, f in ((FLOOR + 0.02, 1.25), (foot + 0.03, 0.9))], 0.008, 'telescope-saddle')
    # Lines along the flanks: two power runs to port, one coolant pipe to starboard.
    side = lambda s, z, dy, out: Vector((s * (0.265 - 0.045 * _t(z) + out), tube_top(z) - dy, z))  # noqa: E731
    zs = [BACK - 0.10 - i * 0.29 for i in range(11)]
    for dy in (0.115, 0.158):
        cable(k, [side(-1, z, dy + (0.004 if i % 2 else 0), 0.036) for i, z in enumerate(zs)], 0.0145)
    k.tube('metal', [side(1, z, 0.135, 0.040) for z in zs], 0.018, 14, 'coolant-pipe')
    for z in joints[1:-1]:
        for dz in (-0.075, 0.075):
            k.rev('metalDark', [(0.018, -0.012), (0.027, -0.012), (0.027, 0.012), (0.018, 0.012)], side(1, z + dz, 0.135, 0.040),
                  (0, 0.13, 1), 14, 'pipe-union')


def walks(k):
    """The service walk either side of the telescope: grating over a lit bilge, ribbed side walls."""
    k.box('rubber', (2 * EDGE, 0.02, BACK - END), (0, FLOOR - 0.060, (BACK + END) / 2), bevel=0, name='bow-bilge')
    n = 46
    for s in (-1, 1):
        x0, x1 = 0.33, EDGE - 0.10
        for i in range(n):
            z = BACK + (END - BACK) * (i + 0.5) / n
            k.box('metalDark', (x1 - x0, 0.028, 0.012), (s * (x0 + x1) / 2, FLOOR, z), bevel=0, name='walk-grating')
        for x in (x0, (x0 + x1) / 2, x1):
            k.box('metalDark', (0.022, 0.044, BACK - END), (s * x, FLOOR - 0.004, (BACK + END) / 2), bevel=0.003, seg=1, name='walk-bearer')
        # side wall between the walk and the deck pan
        wall = EDGE - 0.02
        zs = [BACK + (END - BACK) * i / 6 for i in range(7)]
        k.quads('panelDark', [[(s * wall, FLOOR - 0.06, a), (s * wall, FLOOR - 0.06, b), (s * wall, edge_y(b) - 0.03, b), (s * wall, edge_y(a) - 0.03, a)]
                              for a, b in zip(zs, zs[1:])], toward=(0, 1.0, (BACK + END) / 2), name='bow-side-wall')
        for z in zs[1:-1]:
            h = edge_y(z) - 0.09 - FLOOR
            k.box('metalDark', (0.055, h, 0.060), (s * (wall - 0.028), FLOOR + h / 2, z), bevel=0.010, name='bow-frame')
        for i, (a, b) in enumerate(zip(zs, zs[1:])):
            z, h = (a + b) / 2, edge_y((a + b) / 2) - 0.09 - FLOOR
            size = (0.016, h * 0.62, (a - b) - 0.15)
            at = Vector((s * (wall - 0.010), FLOOR + h * 0.52, z))
            k.box('wallPanel' if i % 2 else 'panelGrey', size, at, bevel=0.006, name='bow-locker-door')
            k.box('metal', (0.014, 0.014, 0.11), at + Vector((-s * 0.012, size[1] * 0.34, 0)), bevel=0.004, seg=1, name='bow-locker-pull')
        # Gunwale: the rolled edge of the pan, with the light for the walk under it.
        section = [(-0.10, -0.105), (-0.10, -0.016), (-0.082, 0.006), (0.055, 0.006), (0.080, -0.022), (0.080, -0.105)]
        rows = [BACK + 0.02, -10.4, -11.2, -12.0, END]
        slab(k, 'panelGrey', [[(s * (EDGE + dx), edge_y(z) + dy, z) for dx, dy in section] for z in rows], 0.0, 'gunwale', smooth=True, crease=30)
        mid = Vector((s * (EDGE - 0.06), edge_y((BACK + END) / 2) - 0.110, (BACK + END) / 2))
        along = Vector((0, edge_y(BACK) - edge_y(END), BACK - END))
        rot = pitch(FALL)
        k.box('lampCool', (0.012, 0.006, along.length - 0.10), mid, rot=rot, bevel=0, name='gunwale-lens')
        habitation.lamp_strip(mid + Vector((0, -0.012, 0)), 8.0, COOL, 0.014, along.length - 0.10, (-s * 0.75, -1, 0), along)
        F = Face((s * EDGE, edge_y((BACK + END) / 2) + 0.006, (BACK + END) / 2), rot)
        for i in range(19):
            k.box('rubber', (0.052, 0.003, 0.086), F.p(-s * 0.012, 0.0004, -1.35 + 0.15 * i), rot=rot, bevel=0, name='demist-slot')


def bulkhead(k):
    """Bow bulkhead: the telescope's socket between two equipment doors, lit from under the shelf."""
    xs = [-EDGE, -0.91, -0.45, 0.0, 0.45, 0.91, EDGE]
    k.quads('panelDark', [[(a, FLOOR - 0.06, END), (b, FLOOR - 0.06, END), (b, _head(b), END), (a, _head(a), END)] for a, b in zip(xs, xs[1:])],
            toward=(0, 1, 0), name='bow-bulkhead')
    centre = Vector((0, tube_top(END) - 0.18, END + 0.002))
    k.rev('metalDark', [(0.225, 0.0), (0.292, 0.0), (0.292, 0.026), (0.276, 0.040), (0.240, 0.040), (0.225, 0.026)], centre, (0, 0, 1), 48, 'socket-ring')
    for i in range(12):
        a = math.tau * (i + 0.5) / 12
        k.bolt(centre + Vector((0.261 * math.cos(a), 0.261 * math.sin(a), 0.040)), (0, 0, 1), 0.010)
    for s in (-1, 1):
        x = s * 0.74
        k.box('metalDark', (0.700, 0.330, 0.014), (x, 0.800, END + 0.007), bevel=0.008, name='bow-door-frame')
        k.box('panelDark', (0.660, 0.290, 0.022), (x, 0.800, END + 0.016), bevel=0.008, name='bow-door')
        for i in range(8):
            k.box('metalDark', (0.300, 0.010, 0.014), (x - s * 0.130, 0.715 + 0.025 * i, END + 0.029), rot=pitch(28), bevel=0, name='bow-door-louvre')
        for i, key in enumerate(('btnGreen', 'btnGreen', 'btnAmber', 'btnGreen', 'btnWhite')):
            k.box(key, (0.026, 0.009, 0.004), (x + s * (0.120 + 0.036 * i), 0.885, END + 0.029), bevel=0, name='bow-door-lamp')
        k.label('OPTIC  COOLING' if s < 0 else 'OPTIC  DRIVE', 0.022, (x + s * 0.175, 0.815, END + 0.0282), (1, 0, 0), (0, 1, 0), 'decalLight')
        k.box('metal', (0.150, 0.016, 0.018), (x + s * 0.190, 0.735, END + 0.036), bevel=0.005, seg=1, name='bow-door-pull')
    # Rolled head of the bulkhead, with a wash of light down the wall under it.
    line = [(x, _head(x) + 0.004, END) for x in (-EDGE + 0.02, -0.91, 0.0, 0.91, EDGE - 0.02)]
    section = [(-0.070, 0.090), (0.0, 0.110), (0.016, 0.085), (0.018, 0.0), (0.0, -0.05), (-0.070, 0.0)]
    slab(k, 'panelGrey', [[(x, y + dy, z + dz) for dy, dz in section] for x, y, z in line], 0.0, 'bulkhead-head', smooth=True, crease=40)
    for s in (-1, 1):
        a, b = Vector((s * 0.36, _head(0.36) - 0.072, END + 0.055)), Vector((s * 1.18, _head(1.18) - 0.072, END + 0.055))
        k.tube('lampCool', [a, Vector((s * 0.91, _head(0.91) - 0.072, END + 0.055)), b], 0.0055, 8, 'bulkhead-lens')
        habitation.lamp_strip((a + b) / 2 + Vector((0, -0.012, 0)), 3.0, COOL, 0.014, (b - a).length, (0, -1, 0.35), b - a)


def deck_pans(k):
    """Fitted covers on the pans outboard, each following the twist of the pan under it."""
    from .expedition_assemblies import pan_point

    def frame(s, u, t):
        c, r, f = pan_point(u, t), pan_point(u + 0.2, t) - pan_point(u - 0.2, t), pan_point(u, t + 0.1) - pan_point(u, t - 0.1)
        right, fore = Vector((s * r.x, r.y, r.z)).normalized() * s, Vector((s * f.x, f.y, f.z)).normalized()
        up = right.cross(fore).normalized()
        return Face((s * c.x, c.y, c.z), Matrix((right, up.cross(right).normalized(), up)).transposed())

    def cover(s, key, u0, u1, t0, t1, top, bevel, name):
        rings = []
        for i in range(7):
            t = t0 + (t1 - t0) * i / 6
            rings.append([frame(s, u, t).p(0, 0, h) for u, h in
                          [(u0, -0.01)] + [(u0 + (u1 - u0) * j / 4, top) for j in range(5)] + [(u1, -0.01)]])
        slab(k, key, rings, bevel, name)

    for s in (-1, 1):
        for i, (t0, t1) in enumerate(((0.075, 0.345), (0.365, 0.620), (0.640, 0.860))):
            u0, u1 = 0.11, 0.89
            cover(s, 'metalDark', u0 - 0.014, u1 + 0.014, t0 - 0.004, t1 + 0.004, 0.005, 0.0, 'pan-seal')
            cover(s, 'panelGrey', u0, u1, t0, t1, 0.014, 0.004, 'pan-cover')
            for u in (u0 + 0.045, u1 - 0.045):
                for t in (t0 + 0.012, (t0 + t1) / 2, t1 - 0.012):
                    P = frame(s, u, t)
                    cap_screw(k, P.p(0, 0, 0.014), P.v(0, 0, 1), 0.0065)
            F = frame(s, 0.5, (t0 + t1) / 2)
            if i == 1:
                for j in range(10):
                    k.box('metalDark', (0.34, 0.010, 0.014), F.p(0, -0.18 + 0.040 * j, 0.018), rot=F.R @ pitch(28), bevel=0, name='pan-louvre')
            else:
                k.box('metal', (0.13, 0.018, 0.012), F.p(s * -0.20, 0, 0.018), rot=F.R, bevel=0.005, seg=1, name='pan-pull')
                k.label('DEMIST DUCT' if i else 'CHIN CAMERA', 0.026, F.p(s * 0.05, 0.0, 0.0145), F.v(1), F.v(0, 1), 'decalLight')


def desk_back(k):
    """Behind the desk: the falling deck its housings stand in, and the bulkhead down to the walk."""
    y = 1.56
    k.quads('panelDark', [[(a, y, BACK), (b, y, BACK), (b, FLOOR - 0.06, BACK), (a, FLOOR - 0.06, BACK)] for a, b in ((-EDGE, 0), (0, EDGE))],
            toward=(0, 1, -20), name='desk-bulkhead')
    k.quads('panelDark', [[(a, y, BACK + 0.03), (b, y, BACK + 0.03), (b, DECK - 0.02, BACK + 0.03), (a, DECK - 0.02, BACK + 0.03)]
                          for a, b in ((-EDGE, 0), (0, EDGE))], toward=(0, 1.3, 0), name='desk-kick')
    k.box('rubber', (2 * EDGE, 0.02, 0.50), (0, DECK - 0.012, BACK + 0.26), bevel=0, name='desk-floor')
    k.quads('panelDark', [[(-0.80, 1.62, -9.30), (0.80, 1.62, -9.30), (0.80, y, BACK), (-0.80, y, BACK)]], toward=(0, 4, -12), name='desk-back')
    k.quads('panelDark', [[(-0.80, 1.62, -9.30), (0.80, 1.62, -9.30), (0.80, 1.20, -9.31), (-0.80, 1.20, -9.31)]], toward=(0, 1.5, 0), name='desk-back')
    for s in (-1, 1):
        k.box('panelGrey', (0.62, 0.52, 0.020), (s * 0.72, 1.04, BACK - 0.012), bevel=0.008, name='desk-access')
        k.box('metalDark', (0.40, 0.30, 0.012), (s * 0.72, 1.04, BACK - 0.026), bevel=0.004, name='desk-access-panel')


def build(k):
    telescope(k)
    walks(k)
    bulkhead(k)
    deck_pans(k)
    desk_back(k)
