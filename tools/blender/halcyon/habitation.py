"""Habitation deck of the HALCYON VII: the room itself and its lighting.

Game metres: +Y up, -Z forward, +X starboard, deck at y = 0. The room runs
from the forward bulkhead (z = -3.00) to the pressure door (z = 5.295) between
side walls at |x| = 3.40; a cove slopes from the wall head (y = 2.52) to the
ceiling (y = 2.98, |x| <= 2.43).

Everything hangs on one frame rhythm (FRAMES): wall pilasters, cove ribs and
ceiling ribs share a station, and the berth partitions stand on two of them.

The room is lit by baked light stored per vertex (bake.py), so every surface
that has to show a pool of light, a wash or a contact shadow is built here as
a regular grid (`relief`) dense enough to carry it, with no hidden back faces.
Furniture lives in habitation_fitout.py.
"""
import math

import bmesh
import bpy
from mathutils import Vector

from . import prims
from .bake import refine
from .common import G

WALL = 3.40
CEIL_Y, CEIL_X = 2.98, 2.43
COVE_Y = 2.52
FWD, AFT = -3.00, 5.295               # finished faces of the two bulkheads
FRAMES = (-2.98, -1.92, -0.14, 1.64, 3.48, 5.32)
BERTH = (-1.92, 1.64)                 # port alcove between two frames
DESK = (-0.88, 1.47)                  # starboard
GALLEY = (2.27, 4.35)                 # starboard
# Wall build-up, bottom to top.
KICK = 0.14
DADO = (0.155, 0.865)
RAIL_Y = 0.915
SOFT = (0.975, 2.245)
BAND = (2.265, 2.495)
UP = Vector((0, 1, 0))


# ------------------------------------------------------------------ primitives
def ticks(length, step, rims=(), extra=()):
    """Sorted stations 0..length no further apart than `step`, with extra
    lines `rims` in from both ends and at `extra`."""
    n = max(1, math.ceil(length / step - 1e-6))
    marks = [length * i / n for i in range(n + 1)]
    marks += [r for r in rims if r < length / 2] + [length - r for r in rims if r < length / 2]
    marks += [e for e in extra if 0 < e < length]
    out = []
    for m in sorted(marks):
        if not out or m - out[-1] > 1e-4:
            out.append(m)
    return out


def relief(k, key, origin, normal, up, us, vs, height=None, skirt=0.0, name='panel', tint=None,
           swap=False, flat=False, sharp=40):
    """A sheet built as a grid, displaced along its normal by height(u, v).

    origin is the (u, v) = (0, 0) corner; v runs along `up`, u along up x normal.
    Carries 'Metric' UVs in metres (swap turns the texture a quarter turn).
    skirt > 0 folds the perimeter back that far, so the sheet reads as a
    plate with thickness without paying for a hidden back face."""
    N, V, O = Vector(normal).normalized(), Vector(up).normalized(), Vector(origin)
    U = V.cross(N)
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('Metric')
    grid = [[bm.verts.new(G(*(O + U * u + V * v + N * (height(u, v) if height else 0.0)))) for u in us] for v in vs]
    uo, vo = O.dot(U), O.dot(V)

    def face(verts, coords):
        f = bm.faces.new(verts)
        for loop, (a, b) in zip(f.loops, coords):
            loop[uvl].uv = (vo + b, uo + a) if swap else (uo + a, vo + b)

    for j in range(len(vs) - 1):
        for i in range(len(us) - 1):
            face((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]),
                 ((us[i], vs[j]), (us[i + 1], vs[j]), (us[i + 1], vs[j + 1]), (us[i], vs[j + 1])))
    if skirt:
        nu, nv = len(us), len(vs)
        rim = ([(i, 0) for i in range(nu)] + [(nu - 1, j) for j in range(1, nv)]
               + [(i, nv - 1) for i in range(nu - 2, -1, -1)] + [(0, j) for j in range(nv - 2, 0, -1)])
        back = [bm.verts.new(G(*(O + U * us[i] + V * vs[j] - N * skirt))) for i, j in rim]
        for a in range(len(rim)):
            b = (a + 1) % len(rim)
            (i0, j0), (i1, j1) = rim[a], rim[b]
            face((grid[j1][i1], grid[j0][i0], back[a], back[b]),
                 ((us[i1], vs[j1]), (us[i0], vs[j0]), (us[i0], vs[j0]), (us[i1], vs[j1])))
    obj = prims._finish(name, bm, k.col, k.M[key], smooth=not flat, tint=tint)
    prims.sharp_by_angle(obj, sharp)
    k.parts.append(obj)
    return obj


def _corner(centre, normal, up, width, height):
    N, V = Vector(normal).normalized(), Vector(up).normalized()
    return Vector(centre) - V.cross(N) * width / 2 - V * height / 2


def panel(k, key, centre, normal, up, width, height, step=0.10, chamfer=0.004, depth=0.016, name='panel',
          tint=None, swap=False, extra_u=(), extra_v=(), press=None):
    """Hard panel: a flat face with a chamfered edge, `depth` thick.
    press = (inset, drop) stamps a shallow recessed field into it."""
    us = ticks(width, step, (chamfer,) + ((press[0], press[0] + 0.012) if press else ()), extra_u)
    vs = ticks(height, step, (chamfer,) + ((press[0], press[0] + 0.012) if press else ()), extra_v)

    def h(u, v):
        d = min(u, width - u, v, height - v)
        if d < chamfer * 0.5:
            return -chamfer
        if press and d > press[0] + 0.006:
            return -press[1]
        return 0.0

    return relief(k, key, _corner(centre, normal, up, width, height), normal, up, us, vs, h, depth, name, tint, swap)


def cushion(k, key, centre, normal, up, width, height, loft=0.032, edge=0.036, channels=0, step=0.11,
            name='cushion', tint=None, piping=None, across=False, puff=0.22):
    """Upholstered pad standing `loft` proud of its rim. channels > 0 sews it
    into that many flutes (along u; across=True runs them along v instead).
    piping names a material for a welt cord sewn round the rim."""
    seam = 0.015
    marks = (0.006, 0.014, 0.024, edge)
    span = width if across else height
    pitch = span / channels if channels else 0
    seams = [pitch * i + d for i in range(1, channels) for d in (-0.026, -seam, -0.006, 0, 0.006, seam, 0.026)]
    us = ticks(width, step, marks, seams if across else ())
    vs = ticks(height, step, marks, () if across else seams)

    def h(u, v):
        e = min(1.0, min(u, width - u) / edge)
        f = min(1.0, min(v, height - v) / edge)
        roll = math.sqrt(max(0.0, 1 - (1 - e) ** 2)) * math.sqrt(max(0.0, 1 - (1 - f) ** 2))
        z = loft * roll
        if channels:
            t = (u if across else v) / pitch
            d = abs(t - round(t)) * pitch
            if 0 < round(t) < channels:
                z -= 0.62 * loft * math.exp(-(d / seam) ** 2) * roll
            z += puff * loft * math.sin(math.pi * (t % 1.0)) * roll
        return z

    obj = relief(k, key, _corner(centre, normal, up, width, height), normal, up, us, vs, h, 0.0, name, tint)
    if piping:
        N, V = Vector(normal).normalized(), Vector(up).normalized()
        U = V.cross(N)
        C = Vector(centre) + N * 0.0035
        r = 0.012
        loop = []
        for sx, sy in ((1, -1), (1, 1), (-1, 1), (-1, -1)):
            cx, cy = sx * (width / 2 - r), sy * (height / 2 - r)
            start = {(1, -1): -90, (1, 1): 0, (-1, 1): 90, (-1, -1): 180}[(sx, sy)]
            for q in range(4):
                a = math.radians(start + q * 30)
                loop.append(C + U * (cx + r * math.cos(a)) + V * (cy + r * math.sin(a)))
        k.tube(piping, loop + [loop[0], loop[1]], 0.0042, 6, name='welt')
    return obj


def plate(k, key, corners, name='backing', tint=0.5):
    """One unrefined quad (game points, wound to face the reader): closes a
    void behind panels or carries nothing but a colour."""
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(G(*p)) for p in corners])
    obj = prims._finish(name, bm, k.col, k.M[key], smooth=False, tint=tint)
    k.parts.append(obj)
    return obj


TEXTURED = ('habPanel', 'habFabric', 'habHeadliner', 'habDeck', 'habCarpet', 'habWood', 'habLeather', 'habLinen',
            'habBlanket', 'habThrow', 'habCabinet')


def box_uv(obj, swap=False):
    """Box-project 'Metric' UVs in metres; swap turns the texture a quarter turn
    (timber grain runs along u)."""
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
            a, b = (co.y, co.z) if axis == 0 else (co.x, co.z) if axis == 1 else (co.x, co.y)
            uv.data[li].uv = (b, a) if swap else (a, b)
    return obj


def bar(k, key, size, origin, bevel=0.004, name='bar', rot=None, seg=2, swap=False, lit=0.0, tint=None):
    """A bevelled box. Unlike Kit.box it is only subdivided for baked light
    when `lit` gives a vertex spacing, and it carries UVs when its material
    takes a detail texture."""
    o = prims.box(name, k.col, size, k.M[key], bevel=bevel, origin=origin, rot=rot, segments=seg, tint=tint)
    if lit:
        refine(o, max_edge=lit, passes=6)
        prims.sharp_by_angle(o, 40)
    axes = [G(*(rot @ Vector(a) if rot is not None else a)) for a in ((1, 0, 0), (0, 1, 0), (0, 0, 1))]
    for face in o.data.polygons:
        if any(abs(face.normal.dot(axis)) > .99998 for axis in axes):
            face.use_smooth = False
    if key in TEXTURED:
        box_uv(o, swap)
    k.parts.append(o)
    return o


def fastener(k, point, normal, r=0.008, key='metalDark', slot=True, up=None):
    """Flush quarter-turn fastener: a low domed head with a driver slot."""
    k.rev(key, [(r, 0.0), (r, 0.0012), (r * 0.72, 0.0024), (0.0, 0.0024)], point, normal, 10, 'fastener')
    if slot:
        N = Vector(normal).normalized()
        V = Vector(up) if up else (Vector((0, 1, 0)) if abs(N.y) < 0.9 else Vector((0, 0, 1)))
        U = V.cross(N).normalized()
        a, b = Vector(point) + N * 0.0027 - U * r * 0.6, Vector(point) + N * 0.0027 + U * r * 0.6
        w = V * 0.0011
        plate(k, 'rubber', [a - w, b - w, b + w, a + w], 'fastener-slot')


def grille(k, centre, normal, up, width, height, slats=6, key='habFrame', depth=0.014):
    """Louvre grille fixed to the surface at `centre`: a dark field behind
    raked slats in a slim frame, standing `depth` proud."""
    N, V = Vector(normal).normalized(), Vector(up).normalized()
    U = V.cross(N)
    C = Vector(centre) + N * (depth + 0.0005)
    well = C - N * depth
    plate(k, 'rubber', [well - U * width / 2 - V * height / 2, well + U * width / 2 - V * height / 2,
                        well + U * width / 2 + V * height / 2, well - U * width / 2 + V * height / 2], 'grille-well')
    rot = _basis(U, V, N)
    for i in range(slats):
        y = (i + 0.5) / slats * height - height / 2
        bar(k, key, (width, height / slats * 0.62, depth), C + V * y - N * depth * 0.45, 0.0015, 'louvre', rot)
    t = 0.012
    for sy in (-1, 1):
        bar(k, key, (width + 2 * t, t, depth + 0.004), C + V * sy * (height / 2 + t / 2) - N * depth * 0.4, 0.002, 'grille-frame', rot)
    for sx in (-1, 1):
        bar(k, key, (t, height, depth + 0.004), C + U * sx * (width / 2 + t / 2) - N * depth * 0.4, 0.002, 'grille-frame', rot)


def _basis(U, V, N):
    """Rotation taking box axes (x, y, z) to (U, V, N)."""
    from mathutils import Matrix
    return Matrix((U, V, N)).transposed()


def placard(k, text, centre, normal, up, height=0.016, width=None, key='panelDark', ink='decalLight'):
    """Engraved legend plate: a slim dark plate with its lettering."""
    N, V = Vector(normal).normalized(), Vector(up).normalized()
    U = V.cross(N)
    w = width or (len(text) * height * 0.78 + 0.03)
    bar(k, key, (w, height * 2.1, 0.003), Vector(centre) + N * 0.0015, 0.001, 'placard', _basis(U, V, N))
    k.label(text, height, Vector(centre) + N * 0.0005 - V * height * 0.5, U, V, ink)


# --------------------------------------------------------------------- lamps
# Each fixture registers the light it gives as it is modelled, so the bake is
# lit from where the lenses are. Watts are Blender's; only ratios matter, and
# LEVEL trims the whole deck at once.
LAMPS = []
LEVEL = 1.2
WARM, SOFT_WHITE = (1.0, 0.75, 0.50), (1.0, 0.92, 0.82)


def lamp_spot(at, watts, colour=WARM, cone=70, blend=0.6, aim=(0, -1, 0), radius=0.03):
    LAMPS.append(dict(kind='SPOT', at=at, watts=watts, colour=colour, cone=cone, blend=blend, aim=aim, radius=radius))


def lamp_strip(at, watts, colour, width, length, aim=(0, -1, 0), along=(0, 0, 1)):
    """Linear source `length` long (along `along`) and `width` wide, shining toward `aim`."""
    LAMPS.append(dict(kind='AREA', at=at, watts=watts, colour=colour, size=(width, length), aim=aim, along=along))


def lights():
    """Create the registered lamps in the scene (after the room is built)."""
    from mathutils import Matrix
    made = []
    for spec in LAMPS:
        data = bpy.data.lights.new('hab-lamp', spec['kind'])
        data.energy, data.color = spec['watts'] * LEVEL, spec['colour']
        if spec['kind'] == 'SPOT':
            data.spot_size, data.spot_blend = math.radians(spec['cone']), spec['blend']
            data.shadow_soft_size = spec['radius']
        else:
            data.shape = 'RECTANGLE'
            data.size, data.size_y = spec['size']
        ob = bpy.data.objects.new('hab-lamp', data)
        bpy.context.scene.collection.objects.link(ob)
        z = -G(*spec['aim']).normalized()
        along = G(*spec.get('along', (0, 0, 1)))
        if abs(along.normalized().dot(z)) > 0.95:
            along = G(1, 0, 0)
        y = (along - z * along.dot(z)).normalized()
        ob.matrix_world = Matrix.Translation(G(*spec['at'])) @ Matrix((y.cross(z), y, z)).transposed().to_4x4()
        made.append(ob)
    return made


# ----------------------------------------------------------------------- deck
def deck(k):
    """Coated plates either side of a carpet runner laid between two rails."""
    top = 0.010
    rows = [FWD, -1.90, -0.70, 0.50, 1.70, 2.90, 4.10, 5.21]
    cols = [0.730, 1.615, 2.500, WALL + 0.02]
    for s in (-1, 1):
        for i in range(3):
            for j in range(len(rows) - 1):
                x0, x1, z0, z1 = cols[i] + 0.004, cols[i + 1] - 0.004, rows[j] + 0.004, rows[j + 1] - 0.004
                cx, cz = s * (x0 + x1) / 2, (z0 + z1) / 2
                tint = 0.5 + 0.4 * (math.sin(i * 12.9898 + j * 78.233 + s) * 43758.5453 % 1.0 - 0.5)
                panel(k, 'habDeck', (cx, top, cz), UP, (0, 0, -1), x1 - x0, z1 - z0, step=0.095, chamfer=0.003,
                      depth=0.012, name='deck-plate', tint=tint)
                for dx in (-1, 1):
                    for dz in (-1, 1):
                        fastener(k, (cx + dx * ((x1 - x0) / 2 - 0.04), top, cz + dz * ((z1 - z0) / 2 - 0.04)), UP,
                                 0.007, up=(0, 0, 1))
                if (i + j) % 3 == 1:
                    # Lift-out service plate: two recessed ring pulls.
                    for dz in (-1, 1):
                        pz = cz + dz * ((z1 - z0) / 2 - 0.12)
                        bar(k, 'rubber', (0.085, 0.002, 0.030), (cx, top + 0.0006, pz), 0.001, 'ring-well')
                        k.tube('metal', [(cx - 0.030, top + 0.003, pz), (cx + 0.030, top + 0.003, pz)], 0.0035, 6, 'ring-pull')
        # Rail between plates and runner, with the walkway lights let into it.
        x = s * 0.6925
        bar(k, 'habFrame', (0.055, 0.016, AFT - 0.09 - FWD), (x, 0.008, (FWD + AFT - 0.09) / 2), 0.003, 'runner-rail')
        z = FWD + 0.45
        while z < AFT - 0.5:
            bar(k, 'lampGuide', (0.012, 0.003, 0.22), (x, 0.0165, z), 0.001, 'walkway-light')
            z += 0.62
    # Carpet: one piece, bound at the ends.
    length = AFT - 0.11 - (FWD - 0.06)
    width = 1.33

    def pile(u, v):
        d = min(u, width - u, v, length - v)
        return 0.007 * math.sqrt(max(0.0, 1 - (1 - min(1.0, d / 0.012)) ** 2))

    relief(k, 'habCarpet', (-width / 2, 0.006, FWD - 0.06 + length), UP, (0, 0, -1),
           ticks(width, 0.095, (0.006, 0.012)), ticks(length, 0.095, (0.006, 0.012)), pile, 0.0, 'runner')
    for z in (FWD - 0.075, AFT - 0.10):
        bar(k, 'habFrame', (1.36, 0.016, 0.05), (0, 0.008, z), 0.003, 'runner-binding')
    # Threshold at the foot of the stair.
    bar(k, 'metalDark', (1.44, 0.02, 0.20), (0, 0.0, FWD - 0.20), 0.005, 'stair-threshold')


# ---------------------------------------------------------------------- walls
def _wall(s, depth, y, z):
    """Point `depth` in from the finished wall face on side s."""
    return Vector((s * (WALL - depth), y, z))


def wall_bay(k, s, z0, z1, soft, hatch=False, vent=False, dado=True, band=True):
    """One bay of side wall between two pilasters. `soft` lists the z-spans
    that take an upholstered pad; the rest of that zone is left to whatever
    is fitted against it."""
    N = Vector((-s, 0, 0))
    za, zb = z0 + 0.062, z1 - 0.062
    mid, length = (za + zb) / 2, zb - za
    if dado:
        halves = [(za, mid - 0.004), (mid + 0.004, zb)] if length > 1.2 else [(za, zb)]
        for n, (a, b) in enumerate(halves):
            c = _wall(s, 0, (DADO[0] + DADO[1]) / 2, (a + b) / 2)
            w, h = b - a, DADO[1] - DADO[0]
            door = hatch and n == 0
            panel(k, 'habPanel', c, N, UP, w, h, name='dado', press=(0.045, 0.004) if door else None)
            for du in (-1, 1):
                for dv in (-1, 1):
                    fastener(k, c + Vector((0, dv * (h / 2 - 0.022), du * (w / 2 - 0.022))), N, 0.0075)
            if door:
                # Service access: recessed pull and its legend.
                bar(k, 'rubber', (0.012, 0.030, 0.11), c + N * 0.001 + Vector((0, h / 2 - 0.085, 0)), 0.002, 'hatch-pull')
                bar(k, 'metal', (0.008, 0.008, 0.094), c + N * 0.004 + Vector((0, h / 2 - 0.078, 0)), 0.002, 'hatch-pull')
            if vent and n == len(halves) - 1:
                grille(k, c + Vector((0, -0.14, 0)), N, UP, min(0.52, w - 0.14), 0.15, 6)
    for a, b in soft:
        w, h = b - a, SOFT[1] - SOFT[0]
        cushion(k, 'habFabric', _wall(s, -0.010, (SOFT[0] + SOFT[1]) / 2, (a + b) / 2), N, UP, w, h,
                loft=0.034, channels=4, piping='habFabric', name='wall-pad',
                tint=0.5 + 0.3 * math.sin(a * 7.1 + s))
    if band:
        c = _wall(s, 0, (BAND[0] + BAND[1]) / 2, mid)
        panel(k, 'habPanel', c, N, UP, length, BAND[1] - BAND[0], name='wall-band')
        if vent:
            grille(k, c, N, UP, min(0.62, length - 0.2), 0.10, 5)
        else:
            for du in (-1, 1):
                fastener(k, c + Vector((0, 0, du * (length / 2 - 0.03))), N, 0.0075)


def pilaster(k, s, z, foot=0.0, head=COVE_Y):
    """Frame standing proud of the wall panels, with a shadow reveal each side."""
    x = s * (WALL - 0.012)
    bar(k, 'habFrame', (0.076, head - foot, 0.108), (x, (foot + head) / 2, z), 0.010, 'pilaster', seg=3)
    for y in (0.34, 1.30, 2.20):
        if foot < y < head:
            k.bolt((s * (WALL - 0.051), y, z), (-s, 0, 0), 0.009, 'metalDark')


def walls(k):
    slope = math.atan2(CEIL_Y - COVE_Y, WALL - CEIL_X)
    cove_len = math.hypot(CEIL_Y - COVE_Y, WALL - CEIL_X)
    a, b = math.cos(slope), math.sin(slope)
    for s in (-1, 1):
        runs = [(FRAMES[0], BERTH[0] - 0.075), (BERTH[1] + 0.075, FRAMES[-1])] if s < 0 else [(FRAMES[0], FRAMES[-1])]
        for z0, z1 in runs:
            length, mid = z1 - z0, (z0 + z1) / 2
            # Continuous runs: dark backing behind the pads, kick plate, utility rail, cove shelf.
            xb = s * (WALL + 0.030)
            plate(k, 'rubber', [(xb, DADO[0] - 0.02, z0), (xb, DADO[0] - 0.02, z1), (xb, COVE_Y + 0.09, z1),
                                (xb, COVE_Y + 0.09, z0)][::s],
                  'wall-backing')
            bar(k, 'metalDark', (0.050, KICK, length), (s * (WALL - 0.008), KICK / 2, mid), 0.008, 'kick-plate')
            bar(k, 'metalDark', (0.036, 0.074, length), (s * (WALL - 0.014), RAIL_Y, mid), 0.007, 'utility-rail')
            bar(k, 'rubber', (0.008, 0.026, length - 0.02), (s * (WALL - 0.031), RAIL_Y, mid), 0.002, 'rail-slot')
            bar(k, 'habFrame', (0.150, 0.030, length), (s * (WALL - 0.066), COVE_Y + 0.004, mid), 0.006, 'cove-shelf')
            bar(k, 'habFrame', (0.012, 0.034, length), (s * (WALL - 0.138), COVE_Y + 0.022, mid), 0.003, 'cove-lip')
            # The cove lamp lies on the shelf behind the lip and looks up the cove.
            bar(k, 'lampHab', (0.022, 0.006, length - 0.16), (s * (WALL - 0.090), COVE_Y + 0.022, mid), 0.002, 'cove-lamp')
            lamp_strip((s * (WALL - 0.090), COVE_Y + 0.030, mid), 9 * length, SOFT_WHITE, 0.022, length - 0.16, (-s * 0.55, 0.83, 0))
            # A second lamp under the shelf grazes down the pads and picks out their flutes.
            bar(k, 'metalDark', (0.030, 0.012, length - 0.10), (s * (WALL - 0.105), COVE_Y - 0.017, mid), 0.002, 'grazer-housing')
            bar(k, 'lampHab', (0.014, 0.004, length - 0.16), (s * (WALL - 0.105), COVE_Y - 0.024, mid), 0.001, 'grazer-lamp')
            lamp_strip((s * (WALL - 0.105), COVE_Y - 0.030, mid), 40 * length, SOFT_WHITE, 0.014, length - 0.16, (s * 0.12, -1, 0))
            bar(k, 'habFrame', (0.008, 0.052, length), (s * (WALL - 0.137), COVE_Y - 0.037, mid), 0.002, 'grazer-valance')
        for i in range(len(FRAMES) - 1):
            z0, z1 = FRAMES[i], FRAMES[i + 1]
            berth = s < 0 and BERTH[0] - 0.01 <= z0 and z1 <= BERTH[1] + 0.01
            if berth:
                continue
            za, zb = z0 + 0.066, z1 - 0.066
            mid = (za + zb) / 2
            if s > 0 and i == 2:
                soft = [(za, 0.33), (0.47, zb)]           # equipment track at z = 0.40 between two pads
            elif s > 0 and i == 3:
                soft = [(za, GALLEY[0] - 0.05)]
            elif s > 0 and i == 4:
                soft = [(GALLEY[1] + 0.05, zb)]
            elif s < 0 and i == 4:
                soft = []                               # book wall (habitation_fitout)
            elif zb - za > 1.2:
                soft = [(za, mid - 0.004), (mid + 0.004, zb)]
            else:
                soft = [(za, zb)]
            wall_bay(k, s, z0, z1, soft, hatch=i in (0, 3), vent=i in (1, 4))
            # Sloped cove panel: the cove lamp washes it, so it is the densest sheet in the room.
            foot = Vector((s * (WALL + 0.008), COVE_Y + 0.060, 0))
            head = Vector((s * (CEIL_X + 0.010), CEIL_Y + 0.004, 0))
            run = head - foot
            centre = (foot + head) / 2 + Vector((0, 0, mid))
            ca, cb = abs(run.x) / run.length, run.y / run.length
            relief(k, 'habHeadliner', _corner(centre, (-s * cb, -ca, 0), (-s * ca, cb, 0), zb - za + 0.02, run.length),
                   (-s * cb, -ca, 0), (-s * ca, cb, 0), ticks(zb - za + 0.02, 0.12), ticks(run.length, 0.045), None, 0.0, 'cove')
        for z in FRAMES:
            if s < 0 and BERTH[0] < z < BERTH[1]:
                continue
            pilaster(k, s, z)
            cx, cy = (WALL - 0.03 + CEIL_X) / 2, (COVE_Y + CEIL_Y) / 2
            from mathutils import Matrix
            bar(k, 'habFrame', (cove_len + 0.07, 0.060, 0.108), (s * cx, cy + 0.006, z), 0.010, 'cove-rib',
                Matrix.Rotation(-s * slope, 3, 'Z'), seg=3)
    # Starboard equipment track behind the desk: the display arm bolts to it.
    for y0, y1 in ((SOFT[0], SOFT[1]),):
        bar(k, 'habFrame', (0.10, y1 - y0, 0.128), (WALL - 0.045, (y0 + y1) / 2, 0.40), 0.008, 'equipment-track', seg=3)
        bar(k, 'rubber', (0.006, y1 - y0 - 0.06, 0.020), (WALL - 0.097, (y0 + y1) / 2, 0.40), 0.002, 'track-slot')
        for y in (SOFT[0] + 0.05, 1.52, 1.86, SOFT[1] - 0.05):
            for dz in (-0.045, 0.045):
                k.bolt((WALL - 0.095, y, 0.40 + dz), (-1, 0, 0), 0.007, 'metalDark')


# -------------------------------------------------------------------- ceiling
SPINE = 0.43                # half-width of the centre service spine
SPINE_Y = CEIL_Y - 0.110    # its underside; the tray hangs clear of the headliner
STRINGER_X = 1.22


def ceiling(k):
    """Coffered headliner under ribs and stringers, and a service spine hung
    below it. The spine carries the downlights and hides a lamp along each
    edge that washes the headliner, so the ceiling is lit without a bare
    source anywhere in it."""
    down, fwd = Vector((0, -1, 0)), Vector((0, 0, -1))
    # Closure above everything, seen only in the joints.
    plate(k, 'rubber', [(-CEIL_X - 0.02, CEIL_Y + 0.045, FWD), (CEIL_X + 0.02, CEIL_Y + 0.045, FWD),
                        (CEIL_X + 0.02, CEIL_Y + 0.045, AFT), (-CEIL_X - 0.02, CEIL_Y + 0.045, AFT)], 'ceiling-closure')
    for z in FRAMES:
        bar(k, 'habFrame', (2 * CEIL_X + 0.02, 0.064, 0.108), (0, CEIL_Y - 0.022, z), 0.010, 'ceiling-rib', seg=3)
        for sx in (-1, 1):
            bar(k, 'metalDark', (0.070, 0.040, 0.060), (sx * 0.26, SPINE_Y + 0.046, z), 0.006, 'spine-hanger')
    for s in (-1, 1):
        bar(k, 'habFrame', (0.050, 0.040, AFT - FWD - 0.02), (s * STRINGER_X, CEIL_Y - 0.012, (FWD + AFT) / 2), 0.008,
            'ceiling-stringer', seg=3)
    for i in range(len(FRAMES) - 1):
        z0, z1 = FRAMES[i] + 0.004, FRAMES[i + 1] - 0.004
        zc, zl = (z0 + z1) / 2, z1 - z0
        # Service spine: a hard tray, closed on top where the stair looks down on it.
        panel(k, 'habPanel', (0, SPINE_Y, zc), down, fwd, 2 * SPINE, zl, step=0.12, depth=0.030, name='spine')
        plate(k, 'habFrame', [(-SPINE, SPINE_Y + 0.030, z0), (-SPINE, SPINE_Y + 0.030, z1), (SPINE, SPINE_Y + 0.030, z1),
                              (SPINE, SPINE_Y + 0.030, z0)], 'spine-top')
        for sx in (-1, 1):
            for sz in (-1, 1):
                fastener(k, (sx * (SPINE - 0.03), SPINE_Y, zc + sz * (zl / 2 - 0.05)), down, 0.0075, up=(0, 0, 1))
        downlight(k, (0, SPINE_Y, zc))
        if zl > 1.3:
            for dz in (-0.30, 0.30):
                grille(k, (0, SPINE_Y, zc + dz * zl), down, (1, 0, 0), 0.080, 0.50, 8, 'metalDark', 0.012)
        ya, yb = FRAMES[i] + 0.060, FRAMES[i + 1] - 0.060
        for s in (-1, 1):
            # Wash lamp on the tray's edge, out of sight from the deck.
            bar(k, 'metalDark', (0.030, 0.010, zl - 0.16), (s * (SPINE - 0.055), SPINE_Y + 0.035, zc), 0.002, 'spine-lamp')
            lamp_strip((s * (SPINE - 0.055), SPINE_Y + 0.046, zc), 10 * zl, SOFT_WHITE, 0.020, zl - 0.20, (s * 0.85, 0.5, 0))
            # Headliner: inner pad from over the spine to the stringer, outer pad out to the cove.
            for xa, xb, step in ((SPINE - 0.10, STRINGER_X - 0.028, 0.08), (STRINGER_X + 0.028, CEIL_X - 0.004, 0.11)):
                cushion(k, 'habHeadliner', (s * (xa + xb) / 2, CEIL_Y + 0.006, (ya + yb) / 2), down, fwd, xb - xa, yb - ya,
                        loft=0.012, edge=0.022, step=step, name='headliner', tint=0.5 + 0.25 * math.sin(i * 3.3 + xa * 5 + s))
    # Eyeball spots on the stringers throw a scallop of warm light down each wall bay.
    for s, bays in ((1, (0, 1, 2, 3, 4)), (-1, (0, 3, 4))):
        for i in bays:
            eyeball(k, (s * STRINGER_X, CEIL_Y - 0.032, (FRAMES[i] + FRAMES[i + 1]) / 2), (s, -0.69, 0))
    # Grab rails under the spine, on standoffs at every frame.
    for s in (-1, 1):
        x, y = s * (SPINE - 0.075), SPINE_Y - 0.050
        k.tube('metal', [(x, y, FWD + 0.16), (x, y, AFT - 0.36)], 0.014, 12, 'grab-rail')
        for z in FRAMES[1:-1] + (FWD + 0.20, AFT - 0.40):
            k.tube('metalDark', [(x, SPINE_Y, z), (x, y, z)], 0.009, 8, 'rail-standoff')
            k.rev('metalDark', [(0.020, 0.0), (0.020, 0.006), (0.012, 0.010)], (x, SPINE_Y - 0.002, z), (0, -1, 0), 12, 'standoff-foot')


def eyeball(k, at, aim, r=0.034):
    """Aimable spot under a stringer: a short stem and a can turned toward the wall."""
    A, P = Vector(aim).normalized(), Vector(at)
    k.rev('metalDark', [(0.0, 0.0), (0.030, 0.0), (0.030, 0.008), (0.014, 0.012), (0.014, 0.030)], P, (0, -1, 0), 16, 'spot-stem')
    C = P + Vector((0, -0.052, 0))
    k.rev('metalDark', [(0.0, -0.030), (r, -0.030), (r + 0.004, -0.024), (r + 0.004, 0.030), (r, 0.034), (r - 0.006, 0.034),
                        (r - 0.006, 0.012)], C, A, 20, 'spot-can')
    k.rev('lampWarm', [(r - 0.006, 0.012), (0.0, 0.012)], C, A, 16, 'spot-lens')
    lamp_spot(C + A * 0.045, 700, WARM, 40, 0.6, aim=aim)


def toe_light(k, at, length, aim, along=(0, 0, 1), watts=16):
    """Toe-kick lamp under a carcass, on its recessed plinth: it lays a low
    warm wash across the deck and draws the furniture's edge."""
    A = Vector(along)
    size = (length if A.x else 0.008, 0.003, length if A.z else 0.008)
    bar(k, 'lampWarm', size, at, 0.001, 'toe-light')
    lamp_strip((at[0], at[1] - 0.006, at[2]), watts * length, WARM, 0.008, length, aim, along)


def downlight(k, at, r=0.046, key='lampWarm'):
    """Surface can on the spine: a turned bezel, a black baffle, and the lens
    set back inside it so the source is hidden until you stand under it."""
    d = (0, -1, 0)
    k.rev('metalDark', [(r + 0.020, 0.0), (r + 0.020, 0.010), (r + 0.012, 0.018), (r, 0.018)], at, d, 28, 'downlight-bezel')
    k.rev('rubber', [(r, 0.018), (r - 0.005, 0.004)], at, d, 28, 'downlight-baffle')
    k.rev(key, [(r - 0.005, 0.004), (0.0, 0.004)], at, d, 28, 'downlight-lens')
    # A pool on the runner, and the spill that reaches the foot of the walls.
    lamp_spot((at[0], at[1] - 0.03, at[2]), 1200, WARM, 42, 0.7)
    lamp_spot((at[0], at[1] - 0.03, at[2]), 300, WARM, 150, 0.5)


# ------------------------------------------------------------------ bulkheads
def bulkhead_lining(k):
    """Panelled faces of the forward and aft bulkheads, to the same build-up
    as the side walls, with what is fitted against them left clear."""
    for z, N in ((FWD, Vector((0, 0, 1))), (AFT, Vector((0, 0, -1)))):
        inner = 1.14 if z == FWD else 1.07         # stairwell cheek / door surround
        for s in (-1, 1):
            x0, x1 = inner, WALL - 0.062
            cx, w = s * (x0 + x1) / 2, x1 - x0
            zf = z + N.z * 0.012
            # Dado, pad zone and top band as on the walls; the pad zone here is hard panel.
            for (y0, y1), nm in ((DADO, 'dado'), (BAND, 'wall-band')):
                panel(k, 'habPanel', (cx, (y0 + y1) / 2, zf), N, UP, w, y1 - y0, name=nm)
                for du in (-1, 1):
                    fastener(k, (cx + du * (w / 2 - 0.03), (y0 + y1) / 2, zf), N, 0.0075)
            halves = [(x0, (x0 + x1) / 2 - 0.004), ((x0 + x1) / 2 + 0.004, x1)]
            for a, b in halves:
                panel(k, 'habPanel', (s * (a + b) / 2, (SOFT[0] + SOFT[1]) / 2, zf), N, UP, b - a, SOFT[1] - SOFT[0],
                      name='bulkhead-panel', tint=0.5 + 0.3 * math.sin(a * 9 + z))
            bar(k, 'metalDark', (w, 0.074, 0.036), (cx, RAIL_Y, z + N.z * 0.018), 0.007, 'utility-rail')
            bar(k, 'rubber', (w - 0.02, 0.026, 0.008), (cx, RAIL_Y, z + N.z * 0.035), 0.002, 'rail-slot')
            bar(k, 'metalDark', (w + 0.07, KICK, 0.05), (cx, KICK / 2, z + N.z * 0.012), 0.008, 'kick-plate')
            # Above the band the bulkhead closes to the cove and ceiling.
            top = [(s * x0, BAND[1] + 0.012, zf), (s * x1, BAND[1] + 0.012, zf),
                   (s * (WALL - 0.02), COVE_Y + 0.05, zf), (s * CEIL_X, CEIL_Y, zf), (s * x0, CEIL_Y, zf)]
            order = top if (N.z > 0) == (s > 0) else top[::-1]
            bm_plate = prims.quads('bulkhead-head', k.col, [order], k.M['habPanel'])
            k.parts.append(bm_plate)


def build(k):
    from . import habitation_fitout
    del LAMPS[:]
    deck(k)
    walls(k)
    ceiling(k)
    bulkhead_lining(k)
    habitation_fitout.build(k)
