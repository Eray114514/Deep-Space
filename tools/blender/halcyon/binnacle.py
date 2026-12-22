"""The flight desk: one low bank of instruments right across the deck. The two
side displays stand level with the tilting primary display and a little behind
it, so the top of the desk is a single straight line kept below the windscreen;
over it the pilot looks down into the bow bay (foredeck). Outboard the desk
turns back to meet the window sills.

Game metres: +Y up, -Z forward. Starboard is described and mirrored. Each wing
is a cast housing whose face looks at the pilot's eye; the fascia is split into
removable plates lying on it with a real gap between them. The primary display
carries its own length of the capping, which still turns with it
(cockpit_avionics.flight_cassette).
"""
import math

from mathutils import Matrix, Vector

from . import habitation
from .common import sharp_by_angle
from .cockpit_avionics import (Face, cap_screw, fluted, glass_seat, hw_dzus, hw_guard, hw_lamp, hw_pot, hw_toggle, pitch,
                               placard, profile, screen, slab, smooth_path, spin, yaw)

SEAT = Vector((1.000, 1.708, -8.990))       # centre of the wing's face
YAW, LEAN = 22, 26
INNER, OUTER = -0.300, 0.458                # ends of the wing, measured outboard from its centre
DECK = 1.055
WASH = (1.0, 0.72, 0.46)
# Aft edge of the deck pans (expedition_assemblies.glare_shield): beam, height, station.
SHIELD = [(1.35, 1.56, -9.46), (1.75, 1.37, -9.24), (2.60, 0.78, -9.35), (3.10, 0.76, -9.40)]


def wing_face(s):
    return Face((s * SEAT.x, SEAT.y, SEAT.z), yaw(-s * YAW) @ pitch(-LEAN))


def _lerp(table, x):
    for a, b in zip(table, table[1:]):
        if x <= b[0]:
            t = max(0.0, (x - a[0]) / (b[0] - a[0]))
            return [p + (q - p) * t for p, q in zip(a[1:], b[1:])]
    return list(table[-1][1:])


def coaming():
    """Stations of the ledge's front lower edge from the desk's end to the starboard sill: (point, up, forward)."""
    F = wing_face(1)
    path = smooth_path([F.p(OUTER - 0.012, 0.196, 0.034), Vector((1.500, 1.890, -8.735)), Vector((1.62, 1.850, -8.590)), Vector((1.80, 1.820, -8.470)),
                        Vector((2.10, 1.810, -8.395)), Vector((2.55, 1.795, -8.355)), Vector((3.02, 1.800, -8.345))], 5)
    heading = [(1.40, 0.34, -0.36, -0.87), (1.62, 0.26, -0.22, -0.94), (1.80, 0.12, -0.14, -0.98), (3.10, 0.0, -0.10, -1.0)]
    out = []
    for i, p in enumerate(path):
        t = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        d = Vector(_lerp(heading, p.x)).normalized()
        n = t.cross(d).normalized()
        out.append((p, n, n.cross(t).normalized()))
    return out


def flip(s, p):
    return Vector((s * p.x, p.y, p.z))


def hood(k, s, line):
    """The ledge from the end of the desk round to the window sill."""
    section = [(0.0, 0.010), (0.004, 0.001), (0.012, -0.004), (0.025, -0.003), (0.034, 0.004), (0.039, 0.018),
               (0.036, 0.235), (0.022, 0.250), (0.0, 0.245)]
    deep = lambda x: 1.0 - 0.38 * max(0.0, min(1.0, (x - 1.5) / 0.5))  # noqa: E731
    rings = [[flip(s, p + n * h + d * (e if e < 0.1 else e * deep(p.x))) for h, e in section] for p, n, d in line]
    slab(k, 'panelDark', rings, name='coaming', smooth=True, crease=40)
    # Carry the surface down to the crash roll on the edge of the deck pans.
    q = []
    rows = []
    for p, n, d in line:
        a = p + n * 0.022 + d * 0.235 * deep(p.x)
        h, z = _lerp(SHIELD, p.x)
        b = Vector((p.x, h - 0.035, z + 0.004))
        mid = a.lerp(b, 0.45) + Vector((0, 0.05 * (a - b).length, 0))
        rows.append([flip(s, c) for c in (a, mid, b)])
    for u, v in zip(rows, rows[1:]):
        q += [[u[j], v[j], v[j + 1], u[j + 1]] for j in range(2)]
    k.quads('panelDark', q, toward=(0, 5, -8), name='coaming-shelf')


def knob(k, F, name, x, y, deg):
    placard(k, F, 'knob-' + name, x, y - 0.005, 0.076, 0.056)
    n = F.v(0, 0, 1)
    k.rev('metal', [(0.0180, 0.0), (0.0180, 0.0020), (0.0160, 0.0034), (0.0, 0.0034)], F.p(x, y), n, 28, 'knob-flange')
    k.rev('cap', [(0.0150, 0.0034), (0.0172, 0.0050), (0.0172, 0.0095), (0.0140, 0.0125), (0.0, 0.0125)], F.p(x, y), n, 28, 'knob-skirt')
    fluted(k, 'cap', F.p(x, y, 0.0125), n, 0.0112, 0.022, 18, 0.085)
    R = F.R @ spin(-deg)
    k.box('decalLight', (0.0018, 0.0046, 0.0005), F.p(x, y, 0.0127) + R @ Vector((0, 0.0143, 0)), rot=R, bevel=0, name='knob-index')


def wing(k, s, idx, kind):
    F = wing_face(s)
    R = F.R
    x0, x1 = sorted((s * INNER, s * OUTER))
    profile(k, 'panelDark', F, [(-0.148, -0.012), (0.196, -0.012), (0.206, -0.030), (0.196, -0.075), (0.10, -0.24), (-0.148, -0.24)],
            x0, x1, 0.006, 'wing-housing')
    # The capping: a straight lip in line with the primary display's.
    profile(k, 'panelDark', F, [(0.197, 0.038), (0.207, 0.046), (0.215, 0.040), (0.219, 0.010), (0.214, -0.070), (0.197, -0.070)],
            x0, x1, 0.003, 'desk-capping')
    # The housing stands in a deck that falls away behind it, out of the pilot's sight.
    rear = [F.p(s * o, 0.10, -0.238) for o in (INNER, 0.08, OUTER)]
    k.quads('panelDark', [[a, b, Vector((b.x, 1.56, -9.62)), Vector((a.x, 1.56, -9.62))] for a, b in zip(rear, rear[1:])],
            toward=(0, 5, -11), name='desk-back')
    # ---- display plate
    ox = -s * 0.015
    k.box('panelDark', (0.566, 0.338, 0.012), F.p(ox, 0.024, -0.006), rot=R, bevel=0.004, name='display-fascia')
    w, h = 0.500, 0.270
    S = Face(F.p(ox, 0.048, 0), R)
    glass_seat(k, S, w, h, 0.014, 0.006)
    screen(k, idx, kind, S, w, h, 0.0024)
    for i in range(6):
        x = ox + (i - 2.5) * (w - 0.015) / 6
        k.box('metalDark', (0.038, 0.015, 0.003), F.p(x, -0.1170, 0.0015), rot=R, bevel=0, name='softkey-seat')
        k.box('panelGrey', (0.032, 0.0105, 0.006), F.p(x, -0.1170, 0.0040), rot=R, bevel=0.002, seg=1, name='softkey')
    k.rev('btnGreen', [(0.0, 0.0), (0.0026, 0.0), (0.0020, 0.0016), (0.0, 0.0018)], F.p(ox + 0.254, -0.1170, 0), F.v(0, 0, 1), 8, 'power-led')
    for x in (-0.273, 0.273):
        for y in (0.183, -0.134):
            cap_screw(k, F.p(ox + x, y, 0.0), F.v(0, 0, 1), 0.0046)
    # ---- control plate outboard of it
    cx = s * 0.364
    k.box('panelDark', (0.176, 0.338, 0.012), F.p(cx, 0.024, -0.006), rot=R, bevel=0.004, name='control-fascia')
    for name, y, deg in ((('baro', 0.136, 30), ('dim', 0.070, -20)) if s < 0 else (('range', 0.136, -30), ('sel', 0.070, 40))):
        knob(k, F, name, cx, y, deg)
    for j, key in enumerate(('btnGreen', 'btnGreen', 'btnAmber')):
        hw_lamp(k, F, cx + (j - 1) * 0.040, 0.016, key if s < 0 else ('btnWhite', 'btnGreen', 'btnGreen')[j])
        if j == 1:
            hw_guard(k, F, cx, -0.042)
        else:
            hw_toggle(k, F, cx + (j - 1) * 0.040, -0.040, 1 if j else -1)
    for x in (-0.076, 0.076):
        for y in (0.183, -0.134):
            hw_dzus(k, F, cx + x, y)
    k.label('ENV  /  BUS' if s < 0 else 'NAV  /  SURVEY', 0.0075, F.p(cx, -0.092, 0.0006), F.v(1), F.v(0, 1), 'decalLight')
    # ---- lower edge: a rolled grab bar the console runs up under
    profile(k, 'panelGrey', F, [(-0.150, -0.02), (-0.150, 0.016), (-0.157, 0.029), (-0.170, 0.034), (-0.184, 0.029), (-0.192, 0.014),
                                (-0.192, -0.02)], x0, x1, 0.003, 'wing-sill')
    # ---- the wash under the capping: lens and the light it gives
    k.box('metalDark', (0.730, 0.005, 0.016), F.p(s * 0.079, 0.1955, 0.026), rot=R, bevel=0.0015, seg=1, name='wash-channel')
    k.box('lampWarm', (0.710, 0.003, 0.007), F.p(s * 0.079, 0.1925, 0.026), rot=R, bevel=0, name='wash-lens')
    habitation.lamp_strip(F.p(s * 0.079, 0.188, 0.030), 1.6, WASH, 0.010, 0.70, F.v(0, -1, -0.42), F.v(1, 0, 0))


def console_nose(k, s):
    """Ground-service plate between the wing's sill and the console's first panel."""
    ring = [(0.695, -8.690), (1.205, -8.690), (1.205, -8.270), (0.695, -8.270)]
    slab(k, 'panelDark', [[(s * x, y, z) for x, z in ring] for y in (1.6480, 1.6560)], 0.0018, 'service-plate')
    F = Face((s * 0.955, 1.6560, -8.42), pitch(-90))
    up = (0, 1, 0)
    for i, x in enumerate((-0.150, -0.090, -0.030)):
        at = F.p(s * x, 0.055 - 0.030 * i, 0)
        k.rev('metalDark', [(0.0215, 0.0), (0.0215, 0.003), (0.0175, 0.005)], at, up, 6, 'socket-flange')
        k.rev('metal', [(0.0165, 0.0), (0.0165, 0.013), (0.0145, 0.015), (0.0, 0.015)], at, up, 20, 'socket-cap')
        k.box('metalDark', (0.024, 0.006, 0.005), at + Vector((0, 0.0165, 0)), rot=yaw(25 + 50 * i), bevel=0.0015, seg=1, name='socket-bar')
    k.tube('metal', smooth_path([F.p(s * -0.010, 0.160, 0.0), F.p(s * -0.008, 0.159, 0.030), F.p(s * 0.010, 0.149, 0.038),
                                 F.p(s * 0.120, 0.085, 0.038), F.p(s * 0.138, 0.075, 0.030), F.p(s * 0.140, 0.074, 0.0)], 4), 0.0065, 10, 'service-handle')
    for x, y in ((-0.235, 0.245), (-0.235, -0.125), (0.232, -0.125), (0.232, 0.245)):
        hw_dzus(k, F, s * x, y)
    k.label('GND SERVICE', 0.010, F.p(s * -0.105, -0.075, 0.0006), F.v(1), F.v(0, 1), 'decalLight')


def apron(k, s, line):
    """Closes the bow below the coaming between the console and the side wall."""
    top, rows = [], []
    for p, n, d in line:
        a = p + d * 0.045 + n * 0.004
        t = min(1.0, max(0.0, (p.x - 1.36) / 0.88))
        foot = Vector((1.25 + 0.70 * t, DECK, p.z - 0.10)) if p.x <= 2.24 else \
            Vector((p.x, 1.62 + 0.14 * (p.x - 2.24) / 0.8, p.z - 0.05))
        rows.append([a.lerp(foot, j / 5) for j in range(6)])
    q = []
    for u, v in zip(rows, rows[1:]):
        q += [[flip(s, c) for c in (u[j], v[j], v[j + 1], u[j + 1])] for j in range(5)]
    skin = k.quads('panelDark', q, toward=(0, 2, -6), name='bow-apron')
    for f in skin.data.polygons:
        f.use_smooth = True
    sharp_by_angle(skin, 40)
    # Knee fairing: the wing's housing carried down to the deck beside the console.
    head = [(0.78, -9.16), (1.38, -8.92), (1.415, -8.80), (1.330, -8.66), (1.235, -8.66), (0.78, -8.84)]
    foot = [(0.78, -9.10), (1.24, -9.02), (1.290, -8.80), (1.265, -8.68), (1.215, -8.68), (0.78, -8.80)]
    slab(k, 'panelDark', [[(s * x, y, z) for x, z in r] for y, r in ((DECK, foot), (1.585, head))], 0.010, 'knee-fairing')
    # Stowage door in the apron, hung on the console side.
    def at(x, y):
        level = [r[0].lerp(r[-1], (r[0].y - y) / (r[0].y - r[-1].y)) for r in rows]     # each row is straight
        for a, b in zip(level, level[1:]):
            if a.x <= x <= b.x:
                return a.lerp(b, (x - a.x) / (b.x - a.x))
        raise RuntimeError('bow apron does not reach its door')

    a, b, c = at(1.50, 1.44), at(1.82, 1.44), at(1.64, 1.62)
    a, b, c = (flip(s, v) for v in (a, b, c))
    right = ((b - a) * s).normalized()
    face = right.cross(c - a).normalized()
    if face.z < 0:
        face = -face
    up = face.cross(right).normalized()
    # The apron is curved and the door flat: its frame is a shallow box standing out of the skin.
    F = Face((a + b) / 2 + face * 0.020, Matrix((right, up, face)).transposed())
    k.box('panelGrey', (0.340, 0.350, 0.014), F.p(0, 0, 0.006), rot=F.R, bevel=0.006, name='bow-locker')
    k.box('metalDark', (0.366, 0.376, 0.090), F.p(0, 0, -0.041), rot=F.R, bevel=0.007, name='bow-locker-frame')
    for i in range(6):
        k.box('metalDark', (0.220, 0.008, 0.010), F.p(0, -0.130 + 0.022 * i, 0.0145), rot=F.R @ pitch(28), bevel=0.002, seg=1, name='bow-louvre')
    for y in (-0.12, 0.12):
        k.rev('metal', [(0.0, 0.0), (0.006, 0.0), (0.006, 0.056), (0.0, 0.056)], F.p(-s * 0.174, y - 0.028, 0.012), F.v(0, 1), 10, 'bow-hinge')
    k.box('metalDark', (0.096, 0.042, 0.008), F.p(s * 0.095, 0.115, 0.015), rot=F.R, bevel=0.004, name='bow-latch-well')
    k.box('metal', (0.070, 0.014, 0.012), F.p(s * 0.095, 0.115, 0.021), rot=F.R, bevel=0.004, name='bow-latch')
    k.label('SURVIVAL  /  02' if s < 0 else 'RATIONS  /  04', 0.0125, F.p(-s * 0.060, 0.110, 0.0136), F.v(1), F.v(0, 1), 'decalLight')
    # A line of light under the coaming, down the apron.
    run = [flip(s, p + d * 0.020 - n * 0.006) for p, n, d in line if 1.66 < p.x < 2.20]
    k.tube('lampWarm', run, 0.0045, 8, 'bow-wash-lens')
    mid = (run[0] + run[-1]) / 2
    habitation.lamp_strip(mid + Vector((0, -0.03, 0.045)), 1.5, WASH, 0.012, (run[-1] - run[0]).length, Vector((0, -1, -0.18)), run[-1] - run[0])


def ledge_rail(k, s):
    """Capping rail on the break between the side wall and its window ledge, with a wash down the wall."""
    from .flight_sidewall import knees
    for z0, z1 in ((-8.25, -7.24), (-7.16, -5.94), (-5.86, -5.02)):
        p = knees((z0 + z1) / 2)[2]
        c = Vector((s * (p.x - 0.022), p.y + 0.014, (z0 + z1) / 2))
        k.box('panelGrey', (0.070, 0.026, z1 - z0), c, bevel=0.008, seg=3, name='ledge-rail')
        k.box('metalDark', (0.018, 0.012, z1 - z0 - 0.03), c + Vector((-s * 0.010, -0.018, 0)), bevel=0.002, seg=1, name='ledge-channel')
        k.box('lampWarm', (0.008, 0.004, z1 - z0 - 0.06), c + Vector((-s * 0.010, -0.025, 0)), bevel=0, name='ledge-lens')
        habitation.lamp_strip(c + Vector((-s * 0.012, -0.034, 0)), 1.15 * (z1 - z0), WASH, 0.010, z1 - z0 - 0.06, Vector((s * 0.35, -1, 0)), (0, 0, 1))
        for z in (z0 + 0.08, z1 - 0.08):
            cap_screw(k, (c.x, c.y + 0.013, z), (0, 1, 0), 0.0058)


def build(k):
    line = coaming()
    for s in (-1, 1):
        wing(k, s, 1 if s < 0 else 2, 'systems' if s < 0 else 'nav')
        hood(k, s, line)
        console_nose(k, s)
        apron(k, s, line)
        ledge_rail(k, s)
