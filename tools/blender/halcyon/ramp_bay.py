"""Aft ramp bay of the HALCYON VII.

The cargo ramp is the pressure door: there is no inner leaf. From the field
bay one looks through a deep portal into a wedge-shaped bay whose floor and
back wall is the closed ramp, lying 36 degrees off the deck. The containment
field stands in the portal and holds the air while the ramp is down.

Three things are built here:

  fixed      the portal bulkhead, the bay's liner (walls, haunches, ceiling),
             work lights, magnetic lock seats and the actuator brackets.
             They join the `interior` node and take the hold's baked light.
  ramp-liner the ramp's inner face: tread plates, cargo roller tracks,
             tie-downs, seal, markings. Same pivot as the `ramp` node; the
             game turns it with the ramp.
  ramp-strut-<side> / ramp-rod-<side>
             one electric actuator a side. The body pivots on the bay wall,
             the rod's eye rides the ramp; the game aims each at the other.

Game metres: +Y up, +Z aft, deck at y = 0. Ramp-local ("flat") coordinates
are (x, h, s): s up the ramp from the hinge line, h off its tread plane.
"""
import math

import bmesh
from mathutils import Matrix, Vector

from . import habitation, prims
from .bake import refine
from .common import G, add_bevel, apply_modifiers
from .interior import Kit, bulkhead
from .surfacing import metric_uv

HINGE = Vector((0.0, -0.06, 15.15))
RUN, RISE = 3.438, 2.529                     # hinge to toe, closed (isobath.ramp_point)
LENGTH = math.hypot(RUN, RISE)
UY, UZ = RISE / LENGTH, RUN / LENGTH         # unit vector up the closed ramp is (0, UY, UZ)
SLOPE = Matrix.Rotation(-math.atan2(RISE, RUN), 3, 'X')
INTO_BAY = (0.0, 1.2, 16.4)

Z_FACE, Z_BACK = 14.82, 15.12                # hold face and bay face of the portal bulkhead
# Half outline of the portal, floor to apex. src/halcyon/ship/ships/halcyon.js
# carries the same numbers (dims.rampPortal) for the containment field.
PORTAL = [(1.92, 0.0), (1.92, 2.03), (1.34, 2.40), (0.0, 2.45)]
CEILING_Y, CEILING_X = 2.485, 1.22
CLEAR = 0.075                                # fixed liner stands this far off the tread plane

STRUT_X = 2.03
STRUT_TOP = (1.88, 15.35)                    # (y, z) of the wall trunnion
STRUT_FOOT = (0.75, 0.07)                    # (s, h) of the rod eye on the ramp
STRUT_BODY, STRUT_ROD = 1.36, 1.33           # lengths; closed 1.485 m, fully open 2.44 m


def half_width(s):
    return 2.18 + 0.20 * min(1.0, s / LENGTH / 0.902)


def wall_x(z):
    """Inner face of the bay's side liner: 7 cm inboard of the ramp's edge."""
    return half_width((z - HINGE.z) / UZ) - 0.07


WALL_YAW = math.atan(0.20 / (0.902 * LENGTH) / UZ)       # the liner walls splay with the ramp


def _yaw(s):
    return Matrix.Rotation(s * WALL_YAW, 3, 'Y')


def wall_bottom(z):
    return HINGE.y + (z - HINGE.z) * RISE / RUN + CLEAR / UZ


def _soffit(x, z):
    """Underside of the hull's own entry soffit (isobath 'Chamfered entry soffit',
    its forward panel; the side liner ends before the aft one begins)."""
    edge = 1.86 + (z - 15.10) / 2.65 * 0.18
    return 2.51 - (x - 1.30) / 1.02 * (2.51 - edge)


def wall_top(z):
    return _soffit(wall_x(z), z) - 0.07


def _to_blender(game):
    c = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
    return c @ game @ c.inverted()


ON_RAMP = _to_blender(Matrix.Translation(HINGE) @ SLOPE.to_4x4())


def _place(parts, matrix):
    for o in parts:
        o.data.transform(matrix)
        o.data.update()
    return parts


def _prism(k, key, outline, h0, h1, bevel=0.004, name='plate', tint=None, lit=0.22):
    """Flat-frame solid: `outline` is a list of (x, s), extruded from h0 to h1."""
    bm = bmesh.new()
    low = [bm.verts.new(G(x, h0, s)) for x, s in outline]
    top = [bm.verts.new(G(x, h1, s)) for x, s in outline]
    n = len(outline)
    bm.faces.new(top)
    bm.faces.new(low[::-1])
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((low[i], low[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    o = prims._finish(name, bm, k.col, k.M[key], smooth=False, tint=tint)
    if bevel:
        add_bevel(o, bevel, 2, 30)
        apply_modifiers(o)
    if lit:
        refine(o, max_edge=lit, passes=5)
    prims.sharp_by_angle(o, 40)
    if key in ('deckTread', 'deckPlate', 'wallPanel'):
        metric_uv(o)
    k.parts.append(o)
    return o


def _tint(i, j):
    return 0.5 + 0.30 * (math.sin(i * 12.9898 + j * 78.233) * 43758.5453 % 1.0 - 0.5)


def _cyl(k, key, a, b, r, segs=14, name='cyl'):
    """Capped cylinder from a to b."""
    a, b = Vector(a), Vector(b)
    length = (b - a).length
    return k.rev(key, [(0.0, 0.0), (r, 0.0), (r, length), (0.0, length)], a, b - a, segs, name)


# ------------------------------------------------------------------ the ramp
def _ramp_liner(k):
    """Inner face of the ramp, in the flat frame. It is the bay's back wall
    when closed and the walking surface when down."""
    top, base = 0.032, 0.010
    stations = [0.06 + (4.24 - 0.06) * i / 16 for i in range(17)]
    # Backing sheet: the dark pan every plate, track and seal sits in.
    k.quads('rubber', [[(-half_width(a) + 0.008, 0.008, a), (half_width(a) - 0.008, 0.008, a),
                        (half_width(b) - 0.008, 0.008, b), (-half_width(b) + 0.008, 0.008, b)]
                       for a, b in zip(stations, stations[1:])], toward=(0, 2, 2), name='ramp-pan')
    for side in (-1, 1):
        # Edge beam and the inflatable seal inboard of it.
        for a, b in ((0.06, 3.85), (3.85, 4.24)):
            _prism(k, 'metalDark', [(side * (half_width(a) - 0.046), a), (side * (half_width(a) - 0.006), a),
                                    (side * (half_width(b) - 0.006), b), (side * (half_width(b) - 0.046), b)],
                   0.008, 0.056, 0.008, 'ramp-edge-beam')
    seal = [(-half_width(0.10) + 0.068, 0.10), (-half_width(3.85) + 0.068, 3.85), (-half_width(4.21) + 0.068, 4.21),
            (half_width(4.21) - 0.068, 4.21), (half_width(3.85) - 0.068, 3.85), (half_width(0.10) - 0.068, 0.10)]
    loop = [(x, 0.046, s) for x, s in seal]
    k.tube('rubber', loop + [loop[0], loop[1]], 0.019, 10, name='ramp-seal')

    # Hinge cover with its hazard band.
    _prism(k, 'metalDark', [(-2.05, 0.10), (2.05, 0.10), (2.05, 0.285), (-2.05, 0.285)], base, top + 0.002, 0.006,
           'hinge-cover')
    for i in range(-10, 10):
        x0 = i * 0.20 + 0.02
        _prism(k, 'paintYellow', [(x0, 0.118), (x0 + 0.10, 0.118), (x0 + 0.19, 0.268), (x0 + 0.09, 0.268)],
               top + 0.002, top + 0.005, 0, 'hazard-chevron', lit=0)

    # Tread plates: a centre lane between two roller tracks, a lane each side.
    rows = [0.30, 1.08, 1.86, 2.64, 3.42, 3.85]
    gap = 0.004

    def lane_edge(s):
        return half_width(s) - 0.36

    for j, (a, b) in enumerate(zip(rows, rows[1:])):
        a, b = a + gap, b - gap
        _prism(k, 'deckTread', [(-0.60, a), (0.60, a), (0.60, b), (-0.60, b)], base, top, 0.004, 'tread-plate',
               _tint(1, j))
        for side in (-1, 1):
            _prism(k, 'deckTread', [(side * 0.78, a), (side * lane_edge(a), a), (side * lane_edge(b), b),
                                    (side * 0.78, b)], base, top, 0.004, 'tread-plate', _tint(side + 1, j))
            # Painted travel limit down each side.
            _prism(k, 'paintYellow', [(side * (lane_edge(a) + 0.03), a), (side * (lane_edge(a) + 0.09), a),
                                      (side * (lane_edge(b) + 0.09), b), (side * (lane_edge(b) + 0.03), b)],
                   base, top - 0.006, 0.003, 'travel-line')
    # Toe: a painted bar across, then one plate to the lip.
    _prism(k, 'paintYellow', [(-lane_edge(3.89), 3.862), (lane_edge(3.89), 3.862), (lane_edge(3.89), 3.912),
                              (-lane_edge(3.89), 3.912)], base, top - 0.006, 0.003, 'travel-line')
    _prism(k, 'deckTread', [(-lane_edge(4.0), 3.93), (lane_edge(4.0), 3.93), (lane_edge(4.0), 4.20),
                            (-lane_edge(4.0), 4.20)], base, top, 0.004, 'toe-plate', _tint(5, 5))
    for side in (-1, 1):
        _prism(k, 'paintYellow', [(side * (lane_edge(3.95) + 0.03), 3.93), (side * (lane_edge(3.95) + 0.09), 3.93),
                                  (side * (lane_edge(4.2) + 0.09), 4.20), (side * (lane_edge(4.2) + 0.03), 4.20)],
               base, top - 0.006, 0.003, 'travel-line')

    # Cleats across the centre lane, clear of the lettering further up.
    for i in range(11):
        k.box('metalDark', (1.08, 0.009, 0.026), (0, top + 0.004, 0.44 + i * 0.205), bevel=0.003, name='cleat')

    # Cargo roller tracks between the lanes.
    for side in (-1, 1):
        x = side * 0.69
        k.box('metalDark', (0.150, 0.012, 3.50), (x, 0.015, 2.07), bevel=0.003, name='roller-bed')
        for dx in (-0.066, 0.066):
            k.box('metal', (0.012, 0.024, 3.50), (x + dx, 0.022, 2.07), bevel=0.003, name='roller-lip')
        for i in range(20):
            s = 0.42 + i * 0.174
            _cyl(k, 'metal', (x - 0.052, 0.024, s), (x + 0.052, 0.024, s), 0.0125, 10, 'roller')
        for s in (0.33, 3.81):
            k.box('metalDark', (0.150, 0.030, 0.035), (x, 0.022, s), bevel=0.006, name='roller-stop')

    # Recessed tie-down rings in the side lanes.
    for side in (-1, 1):
        for j, s in enumerate((0.69, 1.47, 2.25, 3.03)):
            x = side * (1.30 + 0.03 * j)
            k.rev('metalDark', [(0.0, 0.0), (0.086, 0.0), (0.086, 0.003), (0.070, 0.005), (0.0, 0.005)],
                  (x, top - 0.001, s), (0, 1, 0), 24, name='tie-pan')
            ring = [(x + math.cos(math.radians(a)) * 0.044, top + 0.012, s + math.sin(math.radians(a)) * 0.044)
                    for a in range(0, 361, 20)]
            k.tube('metal', ring, 0.0075, 8, name='tie-ring')
            k.box('metalDark', (0.050, 0.016, 0.030), (x, top + 0.011, s - 0.044), bevel=0.004, name='tie-lug')
            for a in (45, 135, 225, 315):
                k.bolt((x + math.cos(math.radians(a)) * 0.070, top + 0.004, s + math.sin(math.radians(a)) * 0.070),
                       (0, 1, 0), r=0.006)

    # Lock strikers: two a side under the wall seats, two under the header seats.
    for side in (-1, 1):
        for s in (1.55, 2.65):
            k.box('metal', (0.078, 0.022, 0.20), (side * (half_width(s) - 0.127), 0.038, s), bevel=0.005,
                  name='lock-striker')
        k.box('metal', (0.20, 0.018, 0.13), (side * 0.95, top + 0.009, 3.75), bevel=0.005, name='lock-striker')
        for dx in (-0.075, 0.075):
            k.bolt((side * 0.95 + dx, top + 0.018, 3.75), (0, 1, 0), r=0.007, key='metalDark')

    # Actuator foot: base, two lugs and the pin the rod eye turns on.
    for side in (-1, 1):
        x, (s, h) = side * STRUT_X, STRUT_FOOT
        k.box('metalDark', (0.16, 0.022, 0.22), (x, 0.021, s), bevel=0.006, name='strut-foot')
        for dx in (-0.040, 0.040):
            k.box('metalDark', (0.016, 0.085, 0.085), (x + dx, 0.062, s), bevel=0.008, name='strut-lug')
        _cyl(k, 'metal', (x - 0.056, h, s), (x + 0.056, h, s), 0.013, 12, 'strut-pin')
        for ds in (-0.085, 0.085):
            for dx in (-0.055, 0.055):
                k.bolt((x + dx, 0.032, s + ds), (0, 1, 0), r=0.007)

    # Lettering, read from the hold with the ramp closed.
    right, up = (-1, 0, 0), (0, 0, 1)
    k.label('AFT RAMP', 0.170, (0, top, 2.985), right, up, 'decalLight')
    k.box('decalLight', (1.02, 0.002, 0.007), (0, top + 0.002, 2.915), bevel=0.0, name='rule')
    k.label('03    /    CARGO ACCESS', 0.046, (0, top, 2.820), right, up, 'decalLight')
    k.label('MAX  18.4 T      FIELD HOLDS ATMOSPHERE', 0.024, (0, top, 2.740), right, up, 'decalLight')
    for side in (-1, 1):
        k.label('KEEP CLEAR   /   RAMP TRAVEL', 0.030, (side * 1.34, top, 1.02), right, up, 'decalLight')
        k.label('TIE-DOWN  2.2 T', 0.018, (side * 1.36, top, 2.42), right, up, 'decalLight')
    # On the toe plate, for whoever walks up from the ground.
    k.label('HALCYON VII    /    AFT RAMP    /    MIND THE FIELD', 0.036, (0, top, 4.085), (1, 0, 0), (0, 0, -1),
            'decalLight')


# ------------------------------------------------------------- fixed fittings
def _bulkhead(k):
    """The wall the portal is cut through, and the hold-side dressing on it."""
    half = [(x, y if i else 0.004) for i, (x, y) in enumerate(PORTAL)]
    portal = half + [(-x, y) for x, y in reversed(half[:-1])]  # counter-clockwise seen from +z
    outer = [(-2.98, -0.05), (2.98, -0.05), (2.98, 2.66), (2.15, 3.12), (-2.15, 3.12), (-2.98, 2.66)]
    wall = bulkhead(k, 'ramp-bulkhead', (Z_FACE + Z_BACK) / 2, Z_BACK - Z_FACE, outer, portal,
                    'wallPanel', 'wallPanel', 'metalDark')
    metric_uv(wall)

    # Surround: bars standing proud of the hold face, following the portal.
    path = PORTAL + [(-x, y) for x, y in reversed(PORTAL[:-1])]
    zs = Z_FACE - 0.022
    for a, b in zip(path, path[1:]):
        a, b = Vector((*a, 0)), Vector((*b, 0))
        d = b - a
        n = Vector((d.y, -d.x, 0)).normalized()
        if n.dot((a + b) / 2 - Vector((0, 1.2, 0))) < 0:
            n.negate()
        mid = (a + b) / 2 + n * 0.068
        k.box('metalDark', (d.length + 0.07, 0.125, 0.060), (mid.x, mid.y, zs), bevel=0.014,
              rot=Matrix.Rotation(math.atan2(d.y, d.x), 3, 'Z'), name='portal-surround')
    for s in (-1, 1):
        # Guide light let into each jamb, and the field emitter rail inside the reveal.
        k.box('lampGuide', (0.014, 1.46, 0.010), (s * 1.975, 1.05, zs - 0.032), bevel=0.003, name='portal-guide')
        for by in (0.16, 1.92):
            k.bolt((s * 1.975, by, zs - 0.030), (0, 0, -1), r=0.010)
        k.box('panelDark', (0.012, 1.78, 0.085), (s * 1.914, 1.02, 15.060), bevel=0.004, name='field-emitter')
        for i in range(9):
            k.box('lampGuide', (0.006, 0.090, 0.012), (s * 1.908, 0.26 + i * 0.19, 15.060), bevel=0.002,
                  name='field-coil')
        # Kick plate at the foot of each jamb.
        k.box('metalDark', (0.96, 0.15, 0.030), (s * 2.50, 0.085, Z_FACE - 0.012), bevel=0.010, name='jamb-kick')

    # Header: status bar and designation.
    zh = Z_FACE - 0.030
    k.box('metalDark', (3.10, 0.22, 0.060), (0, 2.71, zh), bevel=0.016, name='portal-header')
    k.box('panelDark', (1.70, 0.170, 0.070), (0, 2.715, zh - 0.004), bevel=0.010, name='portal-header-face')
    face = zh - 0.040
    k.label('AFT RAMP', 0.056, (0, 2.716, face), (-1, 0, 0), (0, 1, 0), 'decalLight')
    k.label('03   /   CONTAINMENT FIELD', 0.022, (0, 2.674, face), (-1, 0, 0), (0, 1, 0), 'decalLight')
    k.box('lampGuide', (1.10, 0.012, 0.008), (0, 2.646, zh - 0.041), bevel=0.003, name='portal-status')
    for s in (-1, 1):
        k.box('metalDark', (0.36, 0.20, 0.080), (s * 1.26, 2.71, zh - 0.004), bevel=0.018, name='lock-driver')
        k.box('lampGuide', (0.10, 0.014, 0.008), (s * 1.26, 2.645, zh - 0.045), bevel=0.003, name='lock-status')
        for bx, by in ((-0.14, -0.07), (0.14, -0.07), (-0.14, 0.07), (0.14, 0.07)):
            k.bolt((s * 1.26 + bx, 2.71 + by, zh - 0.044), (0, 0, -1), r=0.008)

    # Threshold the field stands on.
    k.box('metalDark', (3.82, 0.014, 0.30), (0, 0.011, 14.97), bevel=0.004, name='portal-threshold')
    for dz in (-0.05, 0.05):
        k.box('rubber', (3.74, 0.006, 0.016), (0, 0.019, 14.97 + dz), bevel=0.002, name='threshold-seal')
    for bx in (-1.62, -0.54, 0.54, 1.62):
        k.box('paintYellow', (0.36, 0.005, 0.040), (bx, 0.0185, 14.87), bevel=0.002, name='threshold-mark')

    # Ramp control station on the starboard jamb; notice on the port jamb.
    cx, cy, zc = 2.46, 1.30, Z_FACE - 0.012
    k.box('metalDark', (0.30, 0.46, 0.030), (cx, cy, zc), bevel=0.012, name='ramp-control')
    k.box('panelDark', (0.25, 0.20, 0.034), (cx, cy + 0.10, zc - 0.002), bevel=0.008, name='ramp-control-face')
    k.label('RAMP', 0.026, (cx, cy + 0.150, zc - 0.021), (-1, 0, 0), (0, 1, 0), 'decalLight')
    for i, key in enumerate(('btnGreen', 'btnAmber', 'btnWhite')):
        k.box(key, (0.040, 0.016, 0.008), (cx + 0.066 - i * 0.066, cy + 0.085, zc - 0.021), bevel=0.003)
    k.label('SEALED      MOVING      FIELD', 0.0085, (cx, cy + 0.050, zc - 0.021), (-1, 0, 0), (0, 1, 0), 'decalLight')
    k.box('rubber', (0.20, 0.15, 0.010), (cx, cy - 0.115, zc - 0.016), bevel=0.004, name='ramp-control-well')
    k.box('paintYellow', (0.050, 0.110, 0.026), (cx, cy - 0.115, zc - 0.030), bevel=0.008, name='ramp-paddle')
    for dx in (-0.070, 0.070):
        k.box('metal', (0.012, 0.130, 0.034), (cx + dx, cy - 0.115, zc - 0.030), bevel=0.004, name='paddle-guard')
    for bx, by in ((-0.125, -0.205), (0.125, -0.205), (-0.125, 0.205), (0.125, 0.205)):
        k.bolt((cx + bx, cy + by, zc - 0.015), (0, 0, -1), r=0.007)
    px, py = -2.46, 1.42
    k.box('paintYellow', (0.46, 0.130, 0.006), (px, py, Z_FACE - 0.003), bevel=0.002, name='placard')
    k.label('NO INNER DOOR', 0.026, (px, py + 0.012, Z_FACE - 0.007), (-1, 0, 0), (0, 1, 0), 'decal')
    k.label('FIELD HOLDS ATMOSPHERE  -  SUIT CHECK BEFORE EXIT', 0.0095, (px, py - 0.032, Z_FACE - 0.007),
            (-1, 0, 0), (0, 1, 0), 'decal')


def _bay(k):
    """Liner of the wedge between the portal and the closed ramp."""
    z0 = Z_BACK
    # The wall runs out where the ramp climbs to meet its top edge.
    z1 = next(z0 + i * 0.001 for i in range(4000) if wall_bottom(z0 + i * 0.001) >= wall_top(z0 + i * 0.001))
    z_aft = HINGE.z + (CEILING_Y - HINGE.y - CLEAR / UZ) * RUN / RISE - 0.02       # ceiling meets the ramp
    for s in (-1, 1):
        stations = [z0 + (z1 - z0) * i / 6 for i in range(7)]
        walls = [[(s * wall_x(a), wall_bottom(a), a), (s * wall_x(b), wall_bottom(b), b),
                  (s * wall_x(b), wall_top(b), b), (s * wall_x(a), wall_top(a), a)]
                 for a, b in zip(stations, stations[1:])]
        metric_uv(k.quads('wallPanel', walls, toward=INTO_BAY, name='bay-wall'))
        # Haunch between wall and ceiling; aft of the wall it comes down to the ramp itself.
        aft = [z1 + (z_aft - z1) * i / 3 for i in range(4)]
        haunch = [[(s * wall_x(a), wall_top(a), a), (s * wall_x(b), wall_top(b), b),
                   (s * CEILING_X, CEILING_Y, b), (s * CEILING_X, CEILING_Y, a)]
                  for a, b in zip(stations, stations[1:])]
        haunch += [[(s * wall_x(a), min(CEILING_Y, wall_bottom(a)), a), (s * wall_x(b), min(CEILING_Y, wall_bottom(b)), b),
                    (s * CEILING_X, CEILING_Y, b), (s * CEILING_X, CEILING_Y, a)]
                   for a, b in zip(aft, aft[1:])]
        metric_uv(k.quads('wallPanel', haunch, toward=INTO_BAY, name='bay-haunch'))

        # Frames on the wall, a wiper along its foot, the harness run under the haunch.
        for z in (15.92, 16.80):
            lo, hi = wall_bottom(z) - 0.01, wall_top(z) + 0.01
            k.box('metalDark', (0.036, hi - lo, 0.070), (s * (wall_x(z) - 0.014), (lo + hi) / 2, z), bevel=0.008,
                  rot=_yaw(s), name='bay-frame')
        k.tube('rubber', [(s * (wall_x(z) - 0.006), wall_bottom(z) - 0.004, z) for z in (z0 + 0.03, z1 - 0.03)],
               0.016, 8, name='bay-wiper')
        for drop, r, key in ((0.085, 0.015, 'rubber'), (0.122, 0.011, 'rubber'), (0.150, 0.008, 'metal')):
            k.tube(key, [(s * (wall_x(z) - 0.024), wall_top(z) - drop, z) for z in (z0 + 0.02, 16.3, 17.20)], r, 8,
                   name='bay-harness')
        for z in (15.62, 16.36, 17.04):
            k.box('metalDark', (0.030, 0.115, 0.034), (s * (wall_x(z) - 0.022), wall_top(z) - 0.115, z), bevel=0.006,
                  name='harness-clamp')
        # Actuator service cover.
        zc, yc = 16.36, 1.46
        along = _yaw(s) @ Vector((0, 0, s))
        x = s * (wall_x(zc) - 0.006)
        k.box('panelDark', (0.012, 0.46, 0.50), (x, yc, zc), bevel=0.004, rot=_yaw(s), name='service-cover')
        for dy in (-0.20, 0.20):
            for dz in (-0.22, 0.22):
                k.bolt((s * (wall_x(zc + dz) - 0.013), yc + dy, zc + dz), (-s, 0, 0), r=0.008)
        k.label('ACTUATOR  03-' + ('S' if s > 0 else 'P'), 0.022, (s * (wall_x(zc) - 0.013), yc + 0.10, zc),
                along, (0, 1, 0), 'decalLight')
        k.label('28 V   /   ISOLATE BEFORE SERVICE', 0.010, (s * (wall_x(zc) - 0.013), yc + 0.06, zc),
                along, (0, 1, 0), 'decalLight')

        # Trunnion bracket the actuator hangs from.
        uy, uz = STRUT_TOP
        xw = wall_x(uz)
        k.box('metalDark', (0.024, 0.24, 0.22), (s * (xw - 0.012), uy, uz), bevel=0.008, rot=_yaw(s),
              name='trunnion-plate')
        for dx in (-0.046, 0.046):
            k.box('metalDark', (0.016, 0.130, 0.130), (s * (STRUT_X + dx), uy, uz), bevel=0.012, name='trunnion-cheek')
        k.box('metalDark', (xw - STRUT_X - 0.046, 0.090, 0.090), (s * (xw + STRUT_X + 0.046) / 2, uy, uz),
              bevel=0.010, name='trunnion-web')
        _cyl(k, 'metal', (s * (STRUT_X - 0.066), uy, uz), (s * (STRUT_X + 0.062), uy, uz), 0.016, 14, 'trunnion-pin')
        for dy in (-0.095, 0.095):
            for dz in (-0.085, 0.085):
                k.bolt((s * (xw - 0.024), uy + dy, uz + dz), (-s, 0, 0), r=0.009)

    # Ceiling, with two recessed work lights.
    metric_uv(k.quads('ceilingPanel', [[(-CEILING_X, CEILING_Y, a), (CEILING_X, CEILING_Y, a),
                                        (CEILING_X, CEILING_Y, b), (-CEILING_X, CEILING_Y, b)]
                                       for a, b in ((z0, 16.2), (16.2, 17.3), (17.3, z_aft))],
                      toward=INTO_BAY, name='bay-ceiling'))
    for z in (15.70, 17.05):
        k.box('metalDark', (2 * CEILING_X, 0.030, 0.060), (0, CEILING_Y - 0.012, z), bevel=0.008, name='bay-rib')
    for s in (-1, 1):
        x, z = s * 0.66, 16.38
        k.box('metalDark', (0.58, 0.030, 0.21), (x, CEILING_Y - 0.012, z), bevel=0.010, name='work-light')
        k.box('lampStrip', (0.50, 0.010, 0.13), (x, CEILING_Y - 0.029, z), bevel=0.003, name='work-light-lens')
        for dx in (-0.265, 0.265):
            k.bolt((x + dx, CEILING_Y - 0.027, z), (0, -1, 0), r=0.007)
        habitation.lamp_strip((x, CEILING_Y - 0.05, z), 34, (0.80, 0.90, 1.0), 0.13, 0.50, aim=(0, -1, 0.12),
                              along=(1, 0, 0))
    k.tube('rubber', [(-2.26, CEILING_Y - 0.012, z_aft + 0.005), (2.26, CEILING_Y - 0.012, z_aft + 0.005)], 0.017, 8,
           name='bay-head-seal')

    # Header lock seats: an electromagnet each, looking square at its striker.
    down = Vector((0, -UZ, UY))
    for s in (-1, 1):
        c = Vector((s * 0.95, CEILING_Y - 0.080, 18.05))
        k.box('metalDark', (0.32, 0.16, 0.22), c, bevel=0.016, name='lock-seat')
        k.rev('metal', [(0.0, 0.0), (0.060, 0.0), (0.060, 0.138), (0.050, 0.150), (0.0, 0.150)],
              c + Vector((0, -0.070, 0.0)), down, 20, name='lock-pole')
        k.box('lampGuide', (0.090, 0.012, 0.008), (c.x, c.y - 0.035, c.z - 0.112), bevel=0.003, name='lock-status')
        for dx in (-0.13, 0.13):
            k.bolt((c.x + dx, c.y + 0.03, c.z - 0.110), (0, 0, -1), r=0.008)

    # Wall lock seats, built square to the ramp and laid onto its slope.
    flat = Kit(k.M, k.col)
    for s in (-1, 1):
        for at in (1.55, 2.65):
            x = s * (half_width(at) - 0.07 - 0.058)
            flat.box('metalDark', (0.116, 0.150, 0.300), (x, CLEAR + 0.090, at), bevel=0.014, name='lock-seat')
            flat.box('metal', (0.074, 0.030, 0.190), (x, CLEAR - 0.002, at), bevel=0.006, name='lock-pole')
            flat.box('lampGuide', (0.008, 0.016, 0.110), (x - s * 0.059, CLEAR + 0.115, at), bevel=0.003,
                     name='lock-status')
            for ds in (-0.115, 0.115):
                flat.bolt((x - s * 0.058, CLEAR + 0.050, at + ds), (-s, 0, 0), r=0.008)
    k.parts += _place(flat.parts, ON_RAMP)


# ---------------------------------------------------------------- actuators
def _struts(k):
    """One electric linear actuator a side, modelled closed along its own axis
    (+z from the wall trunnion) and then laid from trunnion to ramp foot."""
    top = Vector((0.0, *STRUT_TOP))
    s_foot, h_foot = STRUT_FOOT
    foot = Vector((0.0, HINGE.y + s_foot * UY + h_foot * UZ, HINGE.z + s_foot * UZ - h_foot * UY))
    axis = (foot - top).normalized()
    reach = (foot - top).length
    frame = Matrix((Vector((1, 0, 0)), axis.cross(Vector((1, 0, 0))), axis)).transposed()
    for s, tag in ((-1, 'port'), (1, 'stbd')):
        place = _to_blender(Matrix.Translation(Vector((s * STRUT_X, top.y, top.z))) @ frame.to_4x4())
        body = Kit(k.M, k.col)
        _cyl(body, 'metalDark', (-0.036, 0, 0), (0.036, 0, 0), 0.040, 16, 'strut-eye')
        body.box('metalDark', (0.070, 0.070, 0.090), (0, 0, 0.060), bevel=0.012, name='strut-neck')
        body.box('metalDark', (0.118, 0.130, 0.250), (0, 0.006, 0.215), bevel=0.018, name='strut-gearbox')
        _cyl(body, 'panelDark', (0, 0.106, 0.100), (0, 0.106, 0.335), 0.047, 18, 'strut-motor')
        _cyl(body, 'metal', (0, 0.106, 0.335), (0, 0.106, 0.352), 0.036, 18, 'strut-motor-cap')
        body.tube('rubber', [(0, 0.106, 0.100), (0, 0.118, 0.045), (s * 0.075, 0.100, 0.000)], 0.009, 8,
                  name='strut-lead')
        body.rev('metalDark', [(0.0, 0.0), (0.043, 0.0), (0.043, 1.010), (0.050, 1.016), (0.050, 1.052),
                               (0.036, 1.060), (0.0, 1.060)], (0, 0, 0.300), (0, 0, 1), 20, name='strut-tube')
        body.rev('rubber', [(0.030, 0.0), (0.036, 0.0), (0.033, 0.014), (0.030, 0.014)], (0, 0, STRUT_BODY - 0.004),
                 (0, 0, 1), 16, name='strut-wiper')
        for z in (0.46, 0.90, 1.20):
            body.rev('metal', [(0.043, 0.0), (0.0465, 0.004), (0.0465, 0.022), (0.043, 0.026)], (0, 0, z), (0, 0, 1),
                     20, name='strut-band')
        k.begin('ramp-strut-' + tag, (s * STRUT_X, top.y, top.z))
        k.parts += _place(body.parts, place)
        k.end()

        rod = Kit(k.M, k.col)
        _cyl(rod, 'chrome', (0, 0, reach - STRUT_ROD), (0, 0, reach - 0.060), 0.025, 18, 'strut-rod')
        rod.box('metal', (0.050, 0.064, 0.100), (0, 0, reach - 0.030), bevel=0.014, name='strut-rod-eye')
        rod.rev('metal', [(0.025, 0.0), (0.034, 0.004), (0.034, 0.020), (0.025, 0.024)], (0, 0, reach - 0.105),
                (0, 0, 1), 16, name='strut-locknut')
        k.begin('ramp-rod-' + tag, (s * STRUT_X, foot.y, foot.z))
        k.parts += _place(rod.parts, place)
        k.end()


def build(k):
    """Fixed parts into k.parts; `ramp-liner`, `ramp-strut-*` and `ramp-rod-*` as movers."""
    _bulkhead(k)
    _bay(k)
    flat = Kit(k.M, k.col)
    _ramp_liner(flat)
    k.begin('ramp-liner', tuple(HINGE))
    k.parts += _place(flat.parts, ON_RAMP)
    k.end()
    _struts(k)
