"""Interior surfacing: deck plates, the habitation wall system and its ceiling.

Game metres: +Y up, -Z forward, main deck at y = 0. The habitation deck runs
from the forward bulkhead (z = -2.98) to the pressure door (z = 5.40); the
field bay from there to the ramp. Everything here sits on a common bay rhythm:
wall pilasters, cove ribs and ceiling ribs share the same z, so the room reads
as one structure rather than a set of boxes.

Surfaces that take scanned detail in the game (deck*, wall*, ceilingPanel)
get box-projected UVs in metres ('Metric'); the game sets the texture scale.
"""
import math

from mathutils import Matrix

from .bake import refine

TEXTURED = ('deckPlate', 'deckRunner', 'deckTread', 'wallPanel', 'wallSoft', 'ceilingPanel')

HAB_Z0, HAB_Z1 = -2.98, 5.32          # wall / ceiling run of the habitation deck
HAB_BAYS = 5
WALL = 3.40                           # finished face of the wall panels, |x|
CEIL_Y, CEIL_X = 2.98, 2.43           # ceiling plane and its edge, where the cove starts
COVE_Y = 2.52                         # top of the vertical wall, foot of the cove
GAP = 0.008                           # plate seam


def metric_uv(obj):
    """Box-project UVs in metres onto the dominant axis of each face."""
    me = obj.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    uv = me.uv_layers.new(name='Metric')
    verts = me.vertices
    for poly in me.polygons:
        n = poly.normal
        axis = max(range(3), key=lambda i: abs(n[i]))
        for li in poly.loop_indices:
            co = verts[me.loops[li].vertex_index].co
            uv.data[li].uv = (co.y, co.z) if axis == 0 else (co.x, co.z) if axis == 1 else (co.x, co.y)
    return obj


def box(k, key, size, origin, **kw):
    o = k.box(key, size, origin, **kw)
    if key in TEXTURED:
        metric_uv(o)
    return o


def _tint(i, j):
    return 0.5 + 0.32 * (math.sin(i * 12.9898 + j * 78.233) * 43758.5453 % 1.0 - 0.5)


def plate_field(k, key, xs, zs, top=0.008, thick=0.02, hatch=None):
    """Deck plates on a grid of column / row edges, with seams between them."""
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            x0, x1, z0, z1 = xs[i] + GAP / 2, xs[i + 1] - GAP / 2, zs[j] + GAP / 2, zs[j + 1] - GAP / 2
            cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
            box(k, key, (x1 - x0, thick, z1 - z0), (cx, top - thick / 2, cz), bevel=0.004, tint=_tint(i, j))
            if hatch and hatch(i, j):
                # Service hatch: two flush lift slots and four countersunk fasteners.
                for dz in (-1, 1):
                    k.box('rubber', (0.11, 0.004, 0.026), (cx, top + 0.0005, cz + dz * ((z1 - z0) / 2 - 0.09)), bevel=0.004)
                for dx in (-1, 1):
                    for dz in (-1, 1):
                        k.box('metalDark', (0.022, 0.003, 0.022),
                              (cx + dx * ((x1 - x0) / 2 - 0.045), top + 0.0005, cz + dz * ((z1 - z0) / 2 - 0.045)), bevel=0.005)


def hab_floor(k):
    # Plate joints line up across the whole deck, 1.2 m apart from the pressure door forward.
    zs = [5.32 - 1.2 * n for n in range(8)][::-1]            # -3.08 .. 5.32
    runner = [-0.70, 0.0, 0.70]
    plate_field(k, 'deckRunner', runner, [-3.08] + zs[1:], hatch=lambda i, j: j % 2 == 1)
    for s in (-1, 1):
        cols = [0.74, 1.613, 2.487, WALL + 0.04]
        xs = [s * c for c in cols][::s]
        plate_field(k, 'deckPlate', xs, [-3.0] + zs[1:])
        # Recessed guide light along each edge of the walkway.
        box(k, 'metalDark', (0.036, 0.012, zs[-1] + 3.30), (s * 0.72, 0.002, (zs[-1] - 3.30) / 2), bevel=0.004)
        k.box('lampGuide', (0.010, 0.006, zs[-1] + 3.26), (s * 0.72, 0.006, (zs[-1] - 3.30) / 2), bevel=0.002)
    # Threshold plate where the walkway meets the stair.
    k.box('metalDark', (1.40, 0.02, 0.26), (0, -0.002, -3.21), bevel=0.006)
    for x in (-0.45, 0.0, 0.45):
        k.box('lampGuide', (0.30, 0.006, 0.018), (x, 0.0085, -3.30), bevel=0.002)


def field_bay_floor(k):
    zs = [5.50 + 0.98 * n for n in range(11)]                # 5.50 .. 15.30
    plate_field(k, 'deckTread', [-1.57, -0.523, 0.523, 1.57], zs)
    for s in (-1, 1):
        plate_field(k, 'deckTread', sorted((s * 1.71, s * 2.84)), zs)


def _bays():
    step = (HAB_Z1 - HAB_Z0) / HAB_BAYS
    return [HAB_Z0 + step * i for i in range(HAB_BAYS + 1)], step


def hab_walls(k):
    edges, step = _bays()
    length = HAB_Z1 - HAB_Z0
    mid = (HAB_Z0 + HAB_Z1) / 2
    slope = math.atan2(CEIL_Y - COVE_Y, WALL - CEIL_X)
    cove_len = math.hypot(CEIL_Y - COVE_Y, WALL - CEIL_X)
    for s in (-1, 1):
        # Continuous runs: kick plate, its light, the utility rail and the cove shelf.
        box(k, 'metalDark', (0.085, 0.14, length), (s * (WALL + 0.0075), 0.07, mid), bevel=0.010)
        k.box('lampGuide', (0.012, 0.010, length - 0.1), (s * (WALL - 0.034), 0.146, mid), bevel=0.002)
        box(k, 'metalDark', (0.07, 0.09, length), (s * (WALL - 0.005), 0.915, mid), bevel=0.014)
        box(k, 'metalDark', (0.15, 0.04, length), (s * (WALL - 0.055), COVE_Y - 0.01, mid), bevel=0.008)
        # Upward cove light on the shelf washes the sloped return and the ceiling.
        k.box('lampNeutral', (0.024, 0.010, length - 0.2), (s * (WALL - 0.105), COVE_Y + 0.014, mid), bevel=0.003)
        k.box('metalDark', (0.012, 0.035, length), (s * (WALL - 0.124), COVE_Y + 0.025, mid), bevel=0.003)
        for b in range(HAB_BAYS):
            z0, z1 = edges[b] + 0.07, edges[b + 1] - 0.07
            half = (z1 - z0) / 2
            for h in range(2):
                za, zb = z0 + h * half, z0 + (h + 1) * half
                zc, zl = (za + zb) / 2, zb - za - 0.012
                box(k, 'wallPanel', (0.05, 0.70, zl), (s * (WALL + 0.025), 0.52, zc), bevel=0.008)
                box(k, 'wallSoft', (0.07, 1.28, zl - 0.008), (s * (WALL + 0.02), 1.62, zc), bevel=0.032, seg=3)
                box(k, 'wallPanel', (0.05, 0.19, zl), (s * (WALL + 0.025), 2.385, zc), bevel=0.008)
            if b % 2 == 0:
                # Return-air grille in the top band.
                for v in range(5):
                    k.box('rubber', (0.012, 0.014, 0.56), (s * WALL, 2.33 + v * 0.025, (z0 + z1) / 2), bevel=0.003)
            # Sloped cove panel between this bay's ribs.
            cx, cy = (WALL + CEIL_X) / 2, (COVE_Y + CEIL_Y) / 2 + 0.01
            cove = box(k, 'ceilingPanel', (cove_len, 0.03, z1 - z0 - 0.004), (s * cx, cy + 0.03, (z0 + z1) / 2),
                       rot=Matrix.Rotation(-s * slope, 3, 'Z'), bevel=0.006)
            # The cove light falls off steeply across this panel; dense vertices keep the baked wash smooth.
            refine(cove, max_edge=0.05, passes=7)
        # Structural pilasters carry on up the cove and across the ceiling as ribs.
        for z in edges:
            box(k, 'trim', (0.16, COVE_Y, 0.12), (s * (WALL - 0.04), COVE_Y / 2, z), bevel=0.014)
            cx, cy = (WALL - 0.03 + CEIL_X) / 2, (COVE_Y + CEIL_Y) / 2
            box(k, 'trim', (cove_len + 0.06, 0.07, 0.12), (s * cx, cy, z),
                rot=Matrix.Rotation(-s * slope, 3, 'Z'), bevel=0.014)


def hab_ceiling(k):
    edges, step = _bays()
    for z in edges:
        box(k, 'metalDark', (2 * CEIL_X, 0.06, 0.12), (0, CEIL_Y - 0.03, z), bevel=0.012)
    for b in range(HAB_BAYS):
        z0, z1 = edges[b] + 0.06, edges[b + 1] - 0.06
        zc, zl = (z0 + z1) / 2, z1 - z0
        # Raised centre coffer between two linear light channels.
        box(k, 'ceilingPanel', (2.16, 0.03, zl), (0, CEIL_Y + 0.075, zc), bevel=0.006)
        for s in (-1, 1):
            box(k, 'ceilingPanel', (CEIL_X - 1.20, 0.03, zl), (s * (CEIL_X + 1.20) / 2, CEIL_Y + 0.015, zc), bevel=0.006)
            box(k, 'metalDark', (0.12, 0.09, zl), (s * 1.14, CEIL_Y + 0.03, zc), bevel=0.008)
            k.box('lampNeutral', (0.05, 0.012, zl - 0.04), (s * 1.14, CEIL_Y - 0.018, zc), bevel=0.003)


def airlock_leaf(k):
    """Hold-side face of the pressure plug (its forward face is at z = 14.89).

    The leaf itself is the exterior graphite; from the hold it read as a black
    slab. These panels ride with the leaf (build_halcyon adds them to the
    pressure-plug node) and take the cabin's baked light."""
    z = 14.875
    # Two door leaves split on the centreline, the clipped head panel above them.
    for s in (-1, 1):
        box(k, 'wallPanel', (1.90, 1.86, 0.03), (s * 0.97, 1.05, z), bevel=0.010)
        box(k, 'wallSoft', (1.50, 0.62, 0.04), (s * 0.97, 1.32, z - 0.018), bevel=0.028, seg=3)
        # Edge guide lights and the latch bar each side of the split.
        k.box('lampGuide', (0.016, 1.50, 0.010), (s * 1.86, 1.05, z - 0.020), bevel=0.003)
        box(k, 'metalDark', (0.06, 0.34, 0.05), (s * 0.12, 1.02, z - 0.03), bevel=0.012)
    box(k, 'metalDark', (0.035, 1.90, 0.035), (0, 1.05, z - 0.012), bevel=0.008)
    box(k, 'wallPanel', (3.10, 0.40, 0.03), (0, 2.18, z), bevel=0.010)
    box(k, 'metalDark', (3.80, 0.08, 0.045), (0, 1.99, z - 0.01), bevel=0.012)
    box(k, 'metalDark', (3.80, 0.14, 0.045), (0, 0.07, z - 0.01), bevel=0.010)
    for x in (-1.2, -0.4, 0.4, 1.2):
        k.box('paintYellow', (0.34, 0.035, 0.012), (x, 0.07, z - 0.034), bevel=0.003)
    k.label('A I R L O C K   /   R A M P', 0.075, (0, 2.18, z - 0.016), (-1, 0, 0), (0, 1, 0), 'decalLight')


def airlock_frame(k):
    """Fixed surround of the airlock: the pressure frame and soffits are exterior
    graphite, black from the hold. Jambs and a header line them; the header
    stays above the leaf's roll (its edge never rises past y = 2.6)."""
    z = 14.84
    for s in (-1, 1):
        box(k, 'wallPanel', (0.92, 2.66, 0.04), (s * 2.50, 1.33, z), bevel=0.010)
        box(k, 'metalDark', (0.10, 2.70, 0.07), (s * 2.07, 1.35, z - 0.02), bevel=0.014)
        k.box('lampGuide', (0.014, 2.20, 0.010), (s * 2.13, 1.20, z - 0.045), bevel=0.003)
        box(k, 'metalDark', (0.90, 0.14, 0.06), (s * 2.50, 0.07, z - 0.015), bevel=0.010)
    box(k, 'wallPanel', (4.30, 0.40, 0.04), (0, 2.92, z), bevel=0.010)   # stays under the roof skin (y 3.2)
    box(k, 'metalDark', (4.30, 0.09, 0.07), (0, 2.74, z - 0.02), bevel=0.014)


def build(k):
    airlock_frame(k)
    hab_floor(k)
    field_bay_floor(k)
    hab_walls(k)
    hab_ceiling(k)


def retarget_hull(scene, palette):
    """Hull-module pieces the surfacing replaces: the deck slabs become the dark
    sub-floor seen in the plate seams, the stair treads become tread plate."""
    for ob in scene.objects:
        if ob.type != 'MESH':
            continue
        if ob.name.startswith(('Habitation deck', 'Field bay')):
            ob.data.materials[0] = palette['rubber']
        elif ob.name.startswith('Bay bulkhead'):
            ob.data.materials[0] = palette['wallPanel']
            metric_uv(ob)
        elif ob.name.startswith('Stair tread'):
            ob.data.materials[0] = palette['deckTread']
            metric_uv(ob)
