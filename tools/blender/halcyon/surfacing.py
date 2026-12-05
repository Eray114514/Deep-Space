"""Interior surfacing: the field bay's deck plates and the airlock, and the
entry point for the habitation deck (habitation.py).

Game metres: +Y up, -Z forward, main deck at y = 0.

Surfaces that take scanned detail in the game (deck*, wall*, ceilingPanel)
get box-projected UVs in metres ('Metric'); the game sets the texture scale.
"""
import math

from . import habitation

TEXTURED = ('deckPlate', 'deckRunner', 'deckTread', 'wallPanel', 'wallSoft', 'ceilingPanel')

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


def field_bay_floor(k):
    zs = [5.50 + 0.98 * n for n in range(11)]                # 5.50 .. 15.30
    plate_field(k, 'deckTread', [-1.57, -0.523, 0.523, 1.57], zs)
    for s in (-1, 1):
        plate_field(k, 'deckTread', sorted((s * 1.71, s * 2.84)), zs)


def airlock_leaf(k):
    from .doors import airlock_leaf as leaf
    leaf(k)


def airlock_frame(k):
    from .doors import airlock_frame as frame
    frame(k)


def build(k):
    airlock_frame(k)
    field_bay_floor(k)
    habitation.build(k)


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
