"""Aft ramp bay of the HALCYON VII.

The cargo ramp is the pressure door: there is no inner leaf. From the field
bay one looks through a deep portal into a wedge-shaped bay whose floor and
back wall is the closed ramp, lying 36 degrees off the deck. The containment
field stands in the portal and holds the air while the ramp is down.

Three things are built here:

  fixed      the portal bulkhead; the bay, which is bare structure: ring frames
             that carry the hull round the opening, dark skin and stringers
             between them, pipes and light lines running through; the coaming
             the ramp closes against, with the latch drives on it.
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

Z_FACE, Z_BACK = 14.82, 15.12                # hold face and bay face of the portal bulkhead
# Half outline of the portal, floor to apex. src/halcyon/ship/ships/halcyon.js
# carries the same numbers (dims.rampPortal) for the containment field.
PORTAL = [(1.92, 0.0), (1.92, 2.03), (1.34, 2.40), (0.0, 2.45)]
CLEAR = 0.075                                # fixed parts stand this far off the tread plane

# The bay in section: the ring frames' inner edge runs up the wall, across a
# short haunch and over the ceiling; the skin lies DEEP outside it.
HAUNCH_Y, HAUNCH_X, HEAD_Y, CROWN_Y = 2.12, 1.86, 2.46, 2.50
DEEP = 0.135
FRAMES = (15.86, 16.56, 17.26, 17.90)
LATCHES = (1.55, 2.65)                       # up the ramp; aft_door.py has the pins and the windows
HEAD_LATCH = (1.05, 3.885)                   # (x, s) of the pair at the toe
COAMING = 0.25                               # top of the coaming off the tread plane
TRIM = 0.205                                 # the bay is trimmed inside it

STRUT_X = 2.03
STRUT_TOP = (1.88, 15.35)                    # (y, z) of the wall trunnion
STRUT_FOOT = (0.75, 0.07)                    # (s, h) of the rod eye on the ramp
STRUT_BODY, STRUT_ROD = 1.36, 1.33           # lengths; closed 1.485 m, fully open 2.44 m


def half_width(s):
    return 2.18 + 0.20 * min(1.0, s / LENGTH / 0.902)


def wall_x(z):
    """Inner edge of the ring frames: 7 cm inboard of the ramp's edge."""
    return half_width((z - HINGE.z) / UZ) - 0.07


WALL_YAW = math.atan(0.20 / (0.902 * LENGTH) / UZ)       # the walls splay with the ramp


def _yaw(s):
    return Matrix.Rotation(s * WALL_YAW, 3, 'Y')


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
    stations = [0.080 + (4.24 - 0.080) * i / 16 for i in range(17)]
    # Backing sheet: the dark pan every plate, track and seal sits in.
    k.quads('rubber', [[(-half_width(a) + 0.008, 0.008, a), (half_width(a) - 0.008, 0.008, a),
                        (half_width(b) - 0.008, 0.008, b), (-half_width(b) + 0.008, 0.008, b)]
                       for a, b in zip(stations, stations[1:])], toward=(0, 2, 2), name='ramp-pan')
    for side in (-1, 1):
        # Edge beam and the inflatable seal inboard of it.
        for a, b in ((0.102, 3.85), (3.85, 4.24)):
            _prism(k, 'metalDark', [(side * (half_width(a) - 0.046), a), (side * (half_width(a) - 0.006), a),
                                    (side * (half_width(b) - 0.006), b), (side * (half_width(b) - 0.046), b)],
                   0.008, 0.056, 0.008, 'ramp-edge-beam')
        # Marker lights let into the beam: the way down at night.
        for i in range(10):
            a = 0.36 + i * 0.38
            _prism(k, 'lampGuide', [(side * (half_width(a) - 0.031), a), (side * (half_width(a) - 0.021), a),
                                    (side * (half_width(a) - 0.021), a + 0.10), (side * (half_width(a) - 0.031), a + 0.10)],
                   0.050, 0.0575, 0, 'ramp-marker', lit=0)

    # Rolling cover: turns with the ramp under the lip of the deck, so the
    # hinge line stays closed all the way down.
    arc = [(0.102, 0.031), (0.080, 0.022)] + [(0.076 * math.cos(math.radians(a)), 0.076 * math.sin(math.radians(a)))
                                              for a in range(14, 112, 8)]
    k.quads('metalDark', [[(-2.05, a[1], a[0]), (2.05, a[1], a[0]), (2.05, b[1], b[0]), (-2.05, b[1], b[0])]
                          for a, b in zip(arc, arc[1:])], away=(0, 0, 0), name='hinge-roll')
    prims.sharp_by_angle(k.parts[-1], 60)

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

    # Strikers for the pair of hooks at the toe. The side pins are in the door's edge.
    for side in (-1, 1):
        x, s = side * HEAD_LATCH[0], HEAD_LATCH[1]
        k.box('metal', (0.20, 0.022, 0.050), (x, 0.032, s), bevel=0.006, name='lock-striker')
        for dx in (-0.075, 0.075):
            k.bolt((x + dx, 0.043, s), (0, 1, 0), r=0.007, key='metalDark')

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
        k.label('KEEP CLEAR   /   RAMP TRAVEL', 0.030, (side * 1.34, top, 0.94), right, up, 'decalLight')
        k.label('TIE-DOWN  2.2 T', 0.018, (side * 1.36, top, 2.42), right, up, 'decalLight')
    # On the toe plate, for whoever walks up from the ground.
    k.label('HALCYON VII    /    AFT RAMP    /    MIND THE FIELD', 0.036, (0, top, 4.085), (1, 0, 0), (0, 0, -1),
            'decalLight')


# ------------------------------------------------------------- fixed fittings
def _keep(ob, point, normal):
    """Cut a part by a plane; what lies on the normal's side stays."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-6, plane_co=G(*point),
                           plane_no=G(*normal), clear_inner=True)
    bm.to_mesh(ob.data)
    bm.free()


def _inside_cheeks(ob):
    """Trim a part to the stern's outer faces beside the door (stern.cheek)."""
    from .stern import cheek_corners
    near, _, head, heel = cheek_corners()[:4]
    for s in (-1, 1):
        a, b, c = [Vector((s * p.x, p.z, p.y)) for p in (near, heel, head)]
        n = (b - a).cross(c - a).normalized()
        if n.z > 0:
            n.negate()                       # into the ship
        _keep(ob, a + n * 0.075, n)


def _bulkhead(k):
    """The wall the portal is cut through, and the hold-side dressing on it."""
    half = [(x, y if i else 0.004) for i, (x, y) in enumerate(PORTAL)]
    portal = half + [(-x, y) for x, y in reversed(half[:-1])]  # counter-clockwise seen from +z
    outer = [(-2.98, -0.05), (2.98, -0.05), (2.98, 2.66), (2.15, 3.12), (-2.15, 3.12), (-2.98, 2.66)]
    wall = bulkhead(k, 'ramp-bulkhead', (Z_FACE + Z_BACK) / 2, Z_BACK - Z_FACE, outer, portal,
                    'wallPanel', 'panelWhite', 'metalDark')
    _inside_cheeks(wall)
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
        k.box('metalDark', (0.60, 0.15, 0.030), (s * 2.32, 0.085, Z_FACE - 0.012), bevel=0.010, name='jamb-kick')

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

    # The bay side of the portal: a doubler bolted round it.
    for a, b in zip(path, path[1:]):
        a, b = Vector((*a, 0)), Vector((*b, 0))
        d = b - a
        n = Vector((d.y, -d.x, 0)).normalized()
        if n.dot((a + b) / 2 - Vector((0, 1.2, 0))) < 0:
            n.negate()
        mid, turn = (a + b) / 2 + n * 0.052, Matrix.Rotation(math.atan2(d.y, d.x), 3, 'Z')
        bar = k.box('metalDark', (d.length + 0.045, 0.094, 0.022), (mid.x, mid.y, Z_BACK + 0.008), bevel=0.007, rot=turn,
                    name='portal-doubler')
        _keep(bar, (0, 0.024, 0), (0, 1, 0))     # down to the deck's lip
        count = max(2, round(d.length / 0.24))
        for i in range(count):
            p = a + d * ((i + 0.5) / count) + n * 0.066
            if p.y > 0.10:
                k.bolt((p.x, p.y, Z_BACK + 0.018), (0, 0, 1), r=0.010)

    # Lip of the deck, over the ramp's rolling cover.
    lip = [(15.085, 0.0185), (15.150, 0.0235)] + [(HINGE.z + 0.083 * math.cos(math.radians(a)),
                                                   HINGE.y + 0.083 * math.sin(math.radians(a))) for a in range(84, 60, -6)]
    k.quads('metalDark', [[(-2.16, a[1], a[0]), (2.16, a[1], a[0]), (2.16, b[1], b[0]), (-2.16, b[1], b[0])]
                          for a, b in zip(lip, lip[1:])], away=(0, -0.5, 15.1), name='deck-lip')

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


def _offset(path, d):
    """An open 2-D path moved `d` to its right, corners mitred."""
    out = []
    for i, p in enumerate(path):
        dirs = [(path[j + 1] - path[j]).normalized() for j in (i - 1, i) if 0 <= j < len(path) - 1]
        n = [Vector((u.y, -u.x)) for u in dirs]
        m = (n[0] + n[-1]).normalized()
        out.append(p + m * (d / m.dot(n[0])))
    return out


def _round(path, r, steps=5):
    """The path with its corners turned to arcs."""
    out = [path[0]]
    for a, b, c in zip(path, path[1:], path[2:]):
        u, v = (a - b).normalized(), (c - b).normalized()
        half = u.angle(v) / 2
        if math.pi / 2 - half < 0.02:        # no corner to speak of
            out.append(b)
            continue
        t = r / math.tan(half)
        mid = b + (u + v).normalized() * (r / math.sin(half))
        p, q = b + u * t - mid, b + v * t - mid
        for i in range(steps + 1):
            w = p.slerp(q, i / steps)
            out.append(mid + w * (r / w.length))
    return out + [path[-1]]


def section(z, out=0.0):
    """The bay in section at z: port wall foot, over the crown, starboard foot;
    `out` metres outside the frames' inner edge."""
    w = wall_x(z)
    half = [Vector(p) for p in ((w, -0.30), (w, HAUNCH_Y), (HAUNCH_X, HEAD_Y), (0.0, CROWN_Y))]
    path = [Vector((-p.x, p.y)) for p in half] + half[-2::-1]
    # Going up port and down starboard the outside is on the left.
    return _round(_offset(path, -out), 0.09 + out)


def _loft(k, key, rows, closed=False, name='loft', toward=None, away=None, tint=None, lit=0.22, sharp=35):
    """Surface through rows of game points; `closed` joins the last row to the first."""
    bm = bmesh.new()
    grid = [[bm.verts.new(G(*p)) for p in row] for row in rows]
    pairs = list(zip(grid, grid[1:])) + ([(grid[-1], grid[0])] if closed else [])
    for a, b in pairs:
        for i in range(len(a) - 1):
            f = bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
            f.normal_update()
    if toward is not None or away is not None:
        c = G(*(toward or away))
        if sum((f.calc_center_median() - c).dot(f.normal) * f.calc_area() for f in bm.faces) * (1 if away else -1) < 0:
            bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    else:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    o = prims._finish(name, bm, k.col, k.M[key], smooth=True, tint=tint)
    if lit:
        refine(o, max_edge=lit, passes=5)
    prims.sharp_by_angle(o, sharp)
    if key in METRIC:
        metric_uv(o)
    k.parts.append(o)
    return o


METRIC = ('deckTread', 'deckPlate', 'wallPanel', 'habPanel')


def _along(path):
    """Points with their run along the path."""
    run, out = 0.0, []
    for a, b in zip(path, path[1:]):
        out.append((run, a, b))
        run += (b - a).length
    return run, out


def _at(path, run):
    total, legs = _along(path)
    for start, a, b in reversed(legs):
        if run >= start:
            d = (b - a).normalized()
            return a + d * (run - start), d
    return path[0], (path[1] - path[0]).normalized()


def _web(k, z, pierced):
    """Web of a ring frame, with its lightening holes."""
    inner, outer = section(z, 0.008), section(z, DEEP + 0.004)
    total, _ = _along(section(z, 0.074))
    mid = section(z, 0.074)
    holes, count = [], round(total / 0.185)
    for i in range(count):
        p, _ = _at(mid, total * (i + 0.5) / count)
        if pierced and p.y > 0.0:
            holes.append(p)
    bm = bmesh.new()
    for dz, want in ((-0.004, -1), (0.004, 1)):
        loops = [inner + outer[::-1]] + [[h + Vector((math.cos(a * math.pi / 9), math.sin(a * math.pi / 9))) * 0.037
                                          for a in range(18)] for h in holes]
        edges = []
        for loop in loops:
            vs = [bm.verts.new(G(p.x, p.y, z + dz)) for p in loop]
            edges += [bm.edges.new((vs[i], vs[(i + 1) % len(vs)])) for i in range(len(vs))]
        res = bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=edges)
        for f in res['geom']:
            if isinstance(f, bmesh.types.BMFace):
                f.normal_update()
                if f.normal.dot(G(0, 0, want)) < 0:
                    f.normal_flip()
    o = prims._finish('frame-web', bm, k.col, k.M['panelWhite'], smooth=False)
    refine(o, max_edge=0.24, passes=3)
    k.parts.append(o)
    for h in holes:                          # each hole has a rolled lip
        k.rev('panelWhite', [(0.0470, 0.004), (0.0400, 0.013), (0.0365, 0.010), (0.0365, -0.010), (0.0400, -0.013),
                             (0.0470, -0.004)][::-1], (h.x, h.y, z), (0, 0, 1), 16, name='frame-hole')


def _frame(k, z):
    """Ring frame: a channel with its web set back between two lips."""
    profile = [(0.004, -0.038), (0.0, -0.034), (0.0, 0.034), (0.004, 0.038), (0.030, 0.038), (0.030, 0.031), (0.009, 0.031),
               (0.009, -0.031), (0.030, -0.031), (0.030, -0.038)]
    rows = [[(p.x, p.y, z + dz) for p in section(z, out)] for out, dz in profile]
    _loft(k, 'panelWhite', rows, closed=True, name='bay-frame', sharp=30)
    _web(k, z, z != FRAMES[-1])              # the last one closes the bay off
    # Foot on the skin.
    for side in (-1, 1):
        rows = [[(p.x, p.y, z + side * dz) for p in section(z, out)]
                for out, dz in ((DEEP - 0.006, 0.0), (DEEP - 0.006, 0.040), (DEEP, 0.041))]
        _loft(k, 'panelWhite', rows, name='frame-foot', toward=(0, 1.2, z))


def _run(section_path, y=None, x=None):
    """Where a line along the bay sits on a section: by height on the starboard wall, or by beam on the crown."""
    pts = [p for p in section_path if p.x >= 0]
    for a, b in zip(pts, pts[1:]):
        if y is not None and (a.y - y) * (b.y - y) <= 0 and a.y != b.y:
            t = (y - a.y) / (b.y - a.y)
        elif x is not None and (a.x - x) * (b.x - x) <= 0 and a.x != b.x:
            t = (x - a.x) / (b.x - a.x)
        else:
            continue
        p, d = a.lerp(b, t), (b - a).normalized()
        return p, Vector((-d.y, d.x)) if Vector((-d.y, d.x)).dot(p - Vector((0, 1.2))) < 0 else Vector((d.y, -d.x))
    raise ValueError((y, x))


def _trim(parts):
    """The bay stops inside the coaming."""
    for o in parts:
        _keep(o, HINGE + Vector((0, UZ, -UY)) * TRIM, (0, UZ, -UY))
    return [o for o in parts if len(o.data.polygons)]


def _bay(k):
    """The wedge between the portal and the closed ramp."""
    b = Kit(k.M, k.col)
    ends = (Z_BACK - 0.01, *FRAMES, 18.42)
    # Skin, one sheet a bay.
    for i, (z0, z1) in enumerate(zip(ends, ends[1:])):
        # Aft of the last frame there is no depth left: a flush panel runs into the coaming.
        out = DEEP if z1 in FRAMES else 0.012
        rows = [[(p.x, p.y, z) for p in section(z, out)] for z in (z0, (z0 + z1) / 2, z1)]
        _loft(b, 'habPanel', rows, name='bay-skin', toward=(0, 1.2, (z0 + z1) / 2), tint=_tint(3, i), sharp=40)
    for z in FRAMES:
        _frame(b, z)
    # Stringers: hat sections on the skin, through every frame.
    hat = [(-0.034, 0.002), (-0.018, 0.004), (-0.012, 0.030), (0.012, 0.030), (0.018, 0.004), (0.034, 0.002)]
    for s in (-1, 1):
        for at in ({'y': 0.42}, {'y': 0.78}, {'y': 1.14}, {'y': 1.50}, {'x': 1.16}, {'x': 0.78}, {'x': 0.40}):
            rows = []
            for u, up in hat:
                row = []
                for z in (ends[0], 16.2, 17.3, ends[-1]):
                    p, n = _run(section(z, DEEP), **at)
                    q = p + Vector((n.y, -n.x)) * u + n * up
                    row.append((s * q.x, q.y, z))
                rows.append(row)
            _loft(b, 'habPanel', rows, name='stringer', toward=(0, 1.2, 16.4), sharp=30, tint=0.62)

    for s in (-1, 1):
        wall = lambda z, y, off: (s * (_run(section(z, DEEP), y=y)[0].x - off), y, z)  # noqa: E731
        # Hydraulics and harness run through the frames.
        runs = [(1.985, 0.014, 'metal', 0.052), (1.930, 0.014, 'metal', 0.052), (1.855, 0.021, 'rubber', 0.056),
                (1.800, 0.011, 'rubber', 0.050), (1.772, 0.011, 'rubber', 0.050)]
        for y, r, key, off in runs:
            b.tube(key, [wall(z, y, off) for z in (ends[0], 16.0, 17.0, 17.8)], r, 12, name='bay-run')
            for z in FRAMES[:3]:
                b.rev('rubber', [(r, -0.012), (r + 0.007, -0.010), (r + 0.007, 0.010), (r, 0.012)], wall(z, y, off), (0, 0, 1),
                      14, name='grommet')
        for z in (15.52, 16.21, 16.91):
            x, _, _ = wall(z, 1.88, 0.030)
            b.box('metalDark', (0.030, 0.270, 0.026), (x, 1.878, z), bevel=0.005, name='run-clamp')
            x, _, _ = wall(z, 1.88, 0.077)
            b.box('metalDark', (0.008, 0.270, 0.026), (x, 1.878, z), bevel=0.003, name='run-clamp')
            for y in (2.000, 1.892, 1.758):
                b.bolt((x - s * 0.004, y, z), (-s, 0, 0), r=0.007)

        # Light lines: one lamp between each pair of frames, in the corner of the crown.
        for i, (z0, z1) in enumerate(zip((Z_BACK + 0.03, *FRAMES), FRAMES)):
            z0, z1 = z0 + 0.055, z1 - 0.055
            zc, length = (z0 + z1) / 2, z1 - z0
            x, y = s * 1.62, HEAD_Y + 0.062
            tilt = Matrix.Rotation(s * math.radians(-14), 3, 'Z')
            b.box('metalDark', (0.150, 0.060, length), (x, y, zc), bevel=0.012, rot=tilt, name='bay-lamp')
            b.box('panelDark', (0.104, 0.012, length - 0.050), Vector((x, y, zc)) + tilt @ Vector((0, -0.029, 0)), bevel=0.004,
                  rot=tilt, name='bay-lamp-well')
            b.box('lampStrip', (0.060, 0.010, length - 0.075), Vector((x, y, zc)) + tilt @ Vector((0, -0.033, 0)), bevel=0.003,
                  rot=tilt, name='bay-lamp-lens')
            habitation.lamp_strip((x - s * 0.02, y - 0.055, zc), (16, 19, 19, 18)[i], (0.86, 0.92, 1.0), 0.06, length - 0.08,
                                  aim=(-s * 0.30, -1, 0), along=(0, 0, 1))

        # Drive unit for the actuator, in the second bay.
        x, _, _ = wall(16.21, 1.40, 0.050)
        b.box('metalDark', (0.090, 0.400, 0.360), (x, 1.415, 16.21), bevel=0.016, rot=_yaw(s), name='drive-unit')
        for i in range(7):                   # cooling fins
            b.box('metalDark', (0.022, 0.250, 0.010), (x - s * 0.052, 1.355, 16.09 + i * 0.040), bevel=0.003, rot=_yaw(s),
                  name='drive-fin')
        b.box('panelDark', (0.006, 0.072, 0.300), (x - s * 0.046, 1.555, 16.21), bevel=0.002, rot=_yaw(s), name='drive-label')
        b.label('ACTUATOR 03-' + ('S' if s > 0 else 'P'), 0.020, (x - s * 0.0495, 1.548, 16.21), _yaw(s) @ Vector((0, 0, s)),
                (0, 1, 0), 'decalLight')
        for dz in (-0.11, 0.0, 0.11):
            b.rev('metal', [(0.0, 0.0), (0.020, 0.0), (0.020, 0.030), (0.015, 0.034), (0.0, 0.034)], (x, 1.612, 16.21 + dz),
                  (0, 1, 0), 16, name='drive-plug')
            b.tube('rubber', [(x, 1.640, 16.21 + dz), (x, 1.700, 16.21 + dz), (x + s * 0.004, 1.760, 16.21 + dz * 0.8)], 0.010, 10,
                   name='drive-lead')

        # The actuator hangs from a beam between the bulkhead and the first frame.
        uy, uz = STRUT_TOP
        z0, z1 = Z_BACK, FRAMES[0]
        xw = wall_x(uz)
        for y in (uy - 0.075, uy + 0.075):   # two caps and a web
            b.box('panelWhite', (0.100, 0.012, z1 - z0), (s * (xw + 0.050), y, (z0 + z1) / 2), bevel=0.003, rot=_yaw(s),
                  name='trunnion-cap')
        b.box('panelWhite', (0.010, 0.150, z1 - z0), (s * (xw + 0.012), uy, (z0 + z1) / 2), bevel=0.003, rot=_yaw(s),
              name='trunnion-web')
        b.box('metalDark', (0.030, 0.230, 0.200), (s * (xw - 0.008), uy, uz), bevel=0.010, rot=_yaw(s), name='trunnion-plate')
        for dx in (-0.046, 0.046):
            b.box('metalDark', (0.016, 0.130, 0.130), (s * (STRUT_X + dx), uy, uz), bevel=0.012, name='trunnion-cheek')
        b.box('metalDark', (xw - STRUT_X - 0.040, 0.090, 0.090), (s * (xw + STRUT_X + 0.040) / 2, uy, uz),
              bevel=0.010, name='trunnion-arm')
        _cyl(b, 'metal', (s * (STRUT_X - 0.066), uy, uz), (s * (STRUT_X + 0.062), uy, uz), 0.016, 14, 'trunnion-pin')
        for dy in (-0.092, 0.092):
            for dz in (-0.075, 0.075):
                b.bolt((s * (xw - 0.023), uy + dy, uz + dz), (-s, 0, 0), r=0.010)
        for z in (15.62, 15.76):
            b.bolt((s * (xw + 0.007), uy, z), (-s, 0, 0), r=0.009)
    k.parts += _trim(b.parts)


def coaming_path(d=0.0):
    """Inner edge of the opening in ramp coordinates (x, s), port hinge to
    starboard hinge; `d` metres into the coaming."""
    side = [(half_width(s) - 0.115, s) for s in (-0.02, 1.0, 2.2, 3.40)] + [(1.80, 3.955), (1.55, 3.955),
                                                                                (0.0, 3.955)]
    path = [Vector((-x, s)) for x, s in side] + [Vector(p) for p in side[-2::-1]]
    return _offset(path, -d)


def _coaming(k):
    """The frame the ramp closes against, in the flat frame: seal, hooks, status lights."""
    f = Kit(k.M, k.col)
    side = [(half_width(s) + 0.10, s) for s in (-0.02, 1.0, 2.2, 3.40)]
    # Out past the seal it runs under the hull; the head has the door header above it.
    ring = lambda half: [Vector((-x, s)) for x, s in half] + [Vector(p) for p in half[-2::-1]]  # noqa: E731
    outer = ring(side + [(2.40, 4.10), (1.95, 4.10), (0.0, 4.10)])
    over = ring(side + [(2.40, 4.11), (1.95, 4.23), (0.0, 4.23)])      # the skin of the bay ends on this edge
    low = [0.10, 0.10, 0.10, 0.10, 0.135, 0.155, 0.155]
    low = low + low[-2::-1]
    inner = lambda d, h: [(p.x, h, p.y) for p in coaming_path(d)]  # noqa: E731
    rows = [[(p.x, h, p.y) for p, h in zip(outer, low)], inner(0.125, 0.082), inner(0.112, CLEAR), inner(0.080, CLEAR),
            inner(0.075, CLEAR + 0.012), inner(0.021, CLEAR + 0.012), inner(0.016, CLEAR), inner(0.010, CLEAR),
            inner(0.0, CLEAR + 0.010), inner(0.0, COAMING - 0.014), inner(0.014, COAMING), [(p.x, COAMING - 0.01, p.y) for p in over]]
    _loft(f, 'panelWhite', rows, name='coaming', away=(0, -3.0, 2.0), sharp=25)
    _orient_coaming(f.parts[-1])
    seal = coaming_path(0.048)
    f.tube('rubber', [(p.x, CLEAR + 0.004, p.y) for p in _round(seal, 0.10)], 0.021, 12, name='ramp-seal')
    # Screws along the inner face.
    total, _ = _along(coaming_path())
    for i in range(int(total / 0.21)):
        p, d = _at(coaming_path(), 0.16 + i * 0.21)
        f.bolt((p.x, COAMING - 0.045, p.y), (d.y, 0, -d.x), r=0.007)

    for s in (-1, 1):
        # Side hooks: a drive over each window, one rod between them.
        for at in LATCHES:
            x = s * (half_width(at) - 0.020)
            f.box('metalDark', (0.150, 0.085, 0.250), (x, COAMING + 0.034, at), bevel=0.014, name='latch-drive')
            f.box('metal', (0.090, 0.012, 0.060), (x, COAMING + 0.080, at - 0.070), bevel=0.004, name='latch-cap')
            _cyl(f, 'metal', (x, COAMING + 0.060, at + 0.050), (x, COAMING + 0.112, at + 0.050), 0.026, 18, 'latch-spindle')
            f.box('metalDark', (0.030, 0.016, 0.110), (x - s * 0.030, COAMING + 0.098, at + 0.040), bevel=0.005, name='latch-crank')
            for dx in (-0.058, 0.058):
                for ds in (-0.108, 0.108):
                    f.bolt((x + dx, COAMING + 0.077, at + ds), (0, 1, 0), r=0.007)
            q = half_width(at) - 0.115
            f.box('panelDark', (0.010, 0.052, 0.170), (s * (q - 0.001), 0.150, at), bevel=0.003, name='latch-plate')
            f.box('lampGuide', (0.006, 0.014, 0.110), (s * (q - 0.006), 0.150, at), bevel=0.002, name='lock-status')
        a, b = LATCHES
        rod = lambda t: s * (half_width(t) - 0.066)  # noqa: E731
        f.tube('metal', [(rod(t), COAMING + 0.098, t) for t in (0.55, 1.2, 2.0, b + 0.02)], 0.011, 12, name='latch-rod')
        for t in (0.80, 2.05):
            f.box('metalDark', (0.050, 0.100, 0.030), (rod(t), COAMING + 0.050, t), bevel=0.006, name='rod-guide')
        # Head hooks, on the forward face of the head.
        x, at = s * HEAD_LATCH[0], HEAD_LATCH[1]
        f.box('metalDark', (0.300, 0.130, 0.085), (x, 0.165, at + 0.032), bevel=0.014, name='latch-drive')
        f.box('metal', (0.150, 0.040, 0.034), (x, 0.082, at + 0.018), bevel=0.006, name='latch-jaw')
        f.box('lampGuide', (0.110, 0.012, 0.006), (x, 0.180, at - 0.011), bevel=0.002, name='lock-status')
        for dx in (-0.125, 0.125):
            f.bolt((x + dx, 0.180, at - 0.010), (0, 0, -1), r=0.008)
    f.label('HEAD CLEARANCE 2.3 M', 0.026, (0, 0.165, 3.955 - 0.002), (-1, 0, 0), (0, 1, 0), 'decalLight')
    placed = _place(f.parts, ON_RAMP)
    # The bulkhead takes over at its face.
    for o in placed:
        _keep(o, (0, 0, Z_BACK - 0.01), (0, 0, 1))
    k.parts += placed


def _orient_coaming(o):
    """Outside is away from the middle of the section, not from any one point."""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # The underside faces the ramp: down, in the flat frame.
    low = min(bm.faces, key=lambda f: abs(f.calc_center_median().z - CLEAR) + (0 if abs(f.normal.z) > 0.9 else 9))
    if low.normal.z > 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.to_mesh(o.data)
    bm.free()
    prims.sharp_by_angle(o, 25)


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
    _coaming(k)
    flat = Kit(k.M, k.col)
    _ramp_liner(flat)
    k.begin('ramp-liner', tuple(HINGE))
    k.parts += _place(flat.parts, ON_RAMP)
    k.end()
    _struts(k)
