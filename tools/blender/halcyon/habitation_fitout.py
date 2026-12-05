"""What the habitation deck is fitted with: the berth, the survey desk, the
galley, the lounge wall, and what hangs on the two bulkheads and the stair
cheeks. The room itself is habitation.py.

Game metres: +Y up, -Z forward, +X starboard, deck at y = 0.

Joinery is built the way it would be made: carcasses with a recessed plinth,
fronts that stand a reveal apart, pulls, hinges and latches you can follow,
fiddle rails on every horizontal surface, legends where a crew needs them.
Footprints match the walk blocks in src/halcyon/ship/ships/halcyon.js; nothing
without a block stands more than 0.30 m off a wall.
"""
import math

from mathutils import Matrix, Vector

from .common import apply_modifiers
from .habitation import (AFT, BAND, BERTH, CEIL_Y, COVE_Y, DADO, FWD, KICK, RAIL_Y, SOFT, SOFT_WHITE, UP, WALL, WARM,
                         bar, box_uv, cushion, fastener, grille, lamp_spot, lamp_strip, panel, placard, plate, relief,
                         ticks, toe_light)

PX, NX = Vector((1, 0, 0)), Vector((-1, 0, 0))
PZ, NZ = Vector((0, 0, 1)), Vector((0, 0, -1))


def yaw(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'Y')


def pitch(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'X')


def roll(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'Z')


# ------------------------------------------------------------------- hardware
def bar_pull(k, centre, normal, along, length=0.16, stand=0.026, key='metal'):
    """D-handle: a bar on two posts."""
    C, N, A = Vector(centre), Vector(normal).normalized(), Vector(along).normalized()
    a, b = C - A * length / 2, C + A * length / 2
    k.tube(key, [a, a + N * stand, b + N * stand, b], 0.0055, 10, 'pull')
    for p in (a, b):
        k.rev('metalDark', [(0.011, 0.0), (0.011, 0.004), (0.007, 0.006)], p, N, 12, 'pull-rose')


def flush_pull(k, centre, normal, along, length=0.13):
    """Routed finger pull: a dark well with a bright lip."""
    C, N, A = Vector(centre), Vector(normal).normalized(), Vector(along).normalized()
    S = N.cross(A)
    rot = Matrix((A, S, N)).transposed()
    bar(k, 'rubber', (length, 0.030, 0.004), C + N * 0.0005, 0.002, 'pull-well', rot)
    bar(k, 'metal', (length - 0.012, 0.007, 0.007), C + N * 0.002 + S * 0.010, 0.002, 'pull-lip', rot)


def hinge(k, at, axis, length=0.07, r=0.008):
    k.rev('metalDark', [(r * 0.6, 0.0), (r, 0.004), (r, length - 0.004), (r * 0.6, length)],
          Vector(at) - Vector(axis).normalized() * length / 2, axis, 12, 'hinge')


def latch(k, centre, normal, up):
    """Push-to-release paddle latch in a recessed cup."""
    C, N, V = Vector(centre), Vector(normal).normalized(), Vector(up).normalized()
    U = V.cross(N)
    rot = Matrix((U, V, N)).transposed()
    bar(k, 'metalDark', (0.052, 0.074, 0.006), C + N * 0.002, 0.004, 'latch-cup', rot)
    bar(k, 'metal', (0.036, 0.040, 0.006), C + N * 0.006 - V * 0.010, 0.003, 'latch-paddle', rot)
    k.rev('rubber', [(0.006, 0.0), (0.0, 0.0)], C + N * 0.0052 + V * 0.022, N, 10, 'latch-key')


def label_card(k, centre, normal, up, text=None, w=0.062, h=0.022):
    """Card holder: a bright frame round a paper insert."""
    C, N, V = Vector(centre), Vector(normal).normalized(), Vector(up).normalized()
    U = V.cross(N)
    rot = Matrix((U, V, N)).transposed()
    bar(k, 'metal', (w, h, 0.003), C + N * 0.0015, 0.001, 'card-frame', rot)
    bar(k, 'habLinen', (w - 0.008, h - 0.007, 0.001), C + N * 0.0033, 0.0, 'card', rot)
    if text:
        k.label(text, h * 0.36, C + N * 0.004 - V * h * 0.16, U, V, 'decal')


def socket(k, centre, normal, up):
    """Twin power outlet in a bezel."""
    C, N, V = Vector(centre), Vector(normal).normalized(), Vector(up).normalized()
    U = V.cross(N)
    rot = Matrix((U, V, N)).transposed()
    bar(k, 'metalDark', (0.12, 0.070, 0.006), C + N * 0.003, 0.004, 'socket-bezel', rot)
    for du in (-0.028, 0.028):
        bar(k, 'rubber', (0.040, 0.044, 0.003), C + N * 0.0066 + U * du, 0.004, 'socket-face', rot)
        for dv in (-0.008, 0.008):
            bar(k, 'metal', (0.010, 0.003, 0.001), C + N * 0.0082 + U * du + V * dv, 0.0, 'socket-pin', rot)
    k.rev('btnGreen', [(0.003, 0.0), (0.0, 0.0)], C + N * 0.0062 + V * 0.026, N, 8, 'socket-lamp')


def books(k, x_back, y, z0, z1, face, seed=0, depth=0.17):
    """A row of books standing on a shelf at height y, spines toward `face` (-1 / +1 in x)."""
    keys = ('habLeather', 'habBlanket', 'crateOrange', 'habLinen', 'equipment-enamel', 'habFabric', 'habWood')
    z, i = z0, seed
    while z < z1 - 0.02:
        t = 0.022 + 0.021 * ((math.sin(i * 12.9898) * 43758.5453) % 1.0)
        h = 0.185 + 0.06 * ((math.sin(i * 78.233) * 43758.5453) % 1.0)
        d = depth - 0.03 * ((math.sin(i * 39.3) * 43758.5453) % 1.0)
        if z + t > z1:
            break
        key = keys[i % len(keys)]
        bar(k, key, (d, h, t), (x_back + face * d / 2, y + h / 2, z + t / 2), 0.002, 'book')
        if i % 3 == 0:
            bar(k, 'decalLight', (0.001, 0.012, t * 0.6), (x_back + face * (d + 0.0006), y + h * 0.72, z + t / 2), 0.0, 'book-title')
        z += t + 0.0015
        i += 1


def cabinet_door(k, key, centre, normal, width, height, pull='bar', hinged=1, text=None, vents=0, t=0.020):
    """Overlay door leaf facing `normal` (±x): the slab, its pull opposite the
    hinge side (hinged = ±1 along the door's horizontal), hinge knuckles."""
    N = Vector(normal).normalized()
    U = UP.cross(N)
    C = Vector(centre)
    size = (t, height, width) if abs(N.x) > 0.5 else (width, height, t)
    bar(k, key, size, C - N * t / 2, 0.004, 'door-leaf', lit=0.16 if max(width, height) > 0.5 else 0.0)
    face = C + N * 0.0002
    edge = -hinged * (width / 2 - 0.045)
    if pull == 'bar':
        bar_pull(k, face + U * edge, N, UP, min(0.18, height * 0.5))
    elif pull == 'flush':
        flush_pull(k, face + U * edge + UP * 0.0, N, UP, min(0.13, height * 0.5))
    elif pull == 'latch':
        latch(k, face + U * edge, N, UP)
    for dy in (-1, 1):
        hinge(k, face + U * hinged * (width / 2 + 0.004) + UP * dy * (height / 2 - 0.09) + N * 0.002, UP, 0.06)
    for i in range(vents):
        bar(k, 'rubber', (0.004, 0.010, width * 0.55) if abs(N.x) > 0.5 else (width * 0.55, 0.010, 0.004),
            face + UP * (-height / 2 + 0.07 + i * 0.022), 0.001, 'door-vent')
    if text:
        k.label(text, 0.022, face + N * 0.0004 + UP * (height / 2 - 0.07), U, UP, 'decalLight')


def drawer(k, key, centre, normal, width, height, pull='flush', card=None, lock=False, swap=False, t=0.020):
    N = Vector(normal).normalized()
    U = UP.cross(N)
    C = Vector(centre)
    size = (t, height, width) if abs(N.x) > 0.5 else (width, height, t)
    bar(k, key, size, C - N * t / 2, 0.004, 'drawer-front', swap=swap, lit=0.16 if width > 0.5 else 0.0)
    if pull == 'flush':
        flush_pull(k, C + UP * (height / 2 - 0.030), N, U, min(0.16, width * 0.4))
    else:
        bar_pull(k, C + UP * (height * 0.12), N, U, min(0.20, width * 0.45))
    if card:
        label_card(k, C + N * 0.0002 - U * (width / 2 - 0.07) - UP * (height / 2 - 0.035), N, UP, card)
    if lock:
        k.rev('metal', [(0.009, 0.0), (0.009, 0.003), (0.006, 0.004), (0.0, 0.004)],
              C + U * (width / 2 - 0.05) + UP * (height / 2 - 0.035), N, 14, 'lock')


def fiddle(k, pts, r=0.0045, posts=None, key='metal', drop=0.03):
    """Retaining rail: a rod held off the surface on short posts."""
    k.tube(key, pts, r, 8, 'fiddle')
    for p in (posts if posts is not None else (pts[0], pts[-1])):
        P = Vector(p)
        k.tube(key, [P, P - UP * drop], r * 0.85, 6, 'fiddle-post')


# ----------------------------------------------------------------------- desk
def desk(k):
    """Starboard survey desk: walnut top on a dark frame, drawer pedestal aft,
    a cable riser along the wall and two shelves over it. The display (on the
    equipment track at z = 0.40) and the chair are runtime props."""
    x0, x1, z0, z1, top = 1.80, 2.96, -0.85, 1.41, 0.800
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    bar(k, 'habWood', (x1 - x0, 0.032, z1 - z0), (cx, top - 0.016, cz), 0.009, 'desk-top', seg=3, swap=True, lit=0.085)
    bar(k, 'habFrame', (x1 - x0 - 0.07, 0.046, z1 - z0 - 0.07), (cx + 0.01, top - 0.055, cz), 0.006, 'desk-apron')
    # Writing surface: a felt pad where the chair draws up.
    bar(k, 'habFabric', (0.50, 0.004, 0.76), (2.10, top + 0.0012, -0.12), 0.0015, 'desk-pad', lit=0.10)
    # Cable riser along the wall: outlets, a grommet, a ledge for small things.
    bar(k, 'habCabinet', (WALL - x1 + 0.004, 0.265, z1 - z0), ((WALL + x1) / 2, 0.8325, cz), 0.008, 'desk-riser', lit=0.12)
    for z in (-0.52, 1.02):
        socket(k, (x1 - 0.002, 0.885, z), NX, UP)
    k.rev('rubber', [(0.030, 0.0), (0.030, 0.002), (0.022, 0.003), (0.020, -0.004)], (3.20, 0.965, 0.12), UP, 20, 'grommet')
    for i, dz in enumerate((-0.012, 0.012)):
        k.tube('rubber', [(3.20 + dz, 0.955, 0.12), (3.20 + dz, 1.02, 0.14 + i * 0.03), (3.27, 1.09, 0.28 + i * 0.04),
                          (3.30, 1.13, 0.38)], 0.0045, 8, 'display-lead')
    placard(k, 'SURVEY  /  WS-1', (x1 - 0.002, 0.925, 0.30), NX, UP, 0.011)
    # Pedestal: three drawers toward the aisle on a recessed plinth.
    px0, px1, pz0, pz1 = 1.885, 2.93, 0.70, 1.38
    bar(k, 'habCabinet', (px1 - px0, 0.632, pz1 - pz0), ((px0 + px1) / 2, 0.406, (pz0 + pz1) / 2), 0.006, 'pedestal', lit=0.13)
    bar(k, 'metalDark', (px1 - px0 - 0.06, 0.09, pz1 - pz0 - 0.05), ((px0 + px1) / 2 + 0.03, 0.045, (pz0 + pz1) / 2), 0.004, 'plinth')
    toe_light(k, (px0 + 0.030, 0.082, (pz0 + pz1) / 2), pz1 - pz0 - 0.08, (-0.6, -1, 0))
    zc, w = (pz0 + pz1) / 2, pz1 - pz0 - 0.012
    for (ya, yb), card, lock in (((0.552, 0.718), 'INSTR', True), ((0.378, 0.546), 'CHARTS', False), ((0.100, 0.372), 'CORES', False)):
        drawer(k, 'habCabinet', (px0 - 0.020, (ya + yb) / 2, zc), NX, w, yb - ya, 'bar', card, lock)
    # Forward end stands on a slab leg; a modesty panel and a footrail tie the two ends.
    bar(k, 'habCabinet', (1.00, 0.70, 0.032), (2.43, 0.372, -0.815), 0.006, 'desk-leg', lit=0.13)
    for x in (1.97, 2.89):
        bar(k, 'metalDark', (0.07, 0.022, 0.06), (x, 0.011, -0.815), 0.004, 'leg-foot')
    bar(k, 'habCabinet', (0.020, 0.44, 1.50), (2.925, 0.50, -0.05), 0.004, 'modesty-panel', lit=0.16)
    k.tube('metal', [(2.52, 0.15, -0.80), (2.52, 0.15, 0.70)], 0.016, 14, 'footrail')
    bar(k, 'metalDark', (0.13, 0.030, 1.30), (2.84, 0.705, -0.06), 0.004, 'cable-tray')
    for i, z in enumerate((-0.36, -0.30)):
        k.tube('rubber', [(2.85, 0.70, z), (2.89, 0.52, z + 0.02), (2.905, 0.20, z + 0.03 + i * 0.02), (2.905, 0.03, z + 0.03)],
               0.006, 8, 'power-lead')
    bar(k, 'metalDark', (0.06, 0.035, 0.14), (2.905, 0.02, -0.30), 0.006, 'deck-outlet')
    # Fiddle rail round the back and both ends of the top.
    y = top + 0.030
    fiddle(k, [(x0 + 0.42, y, z0 + 0.018), (x1 - 0.03, y, z0 + 0.018)], posts=[(x0 + 0.42, y, z0 + 0.018), (x1 - 0.03, y, z0 + 0.018)])
    fiddle(k, [(x0 + 0.42, y, z1 - 0.018), (x1 - 0.03, y, z1 - 0.018)], posts=[(x0 + 0.42, y, z1 - 0.018), (x1 - 0.03, y, z1 - 0.018)])
    # Keyboard, toward the chair.
    kx, kz, kw, kd = 2.185, -0.12, 0.31, 0.115
    bar(k, 'panelDark', (kd + 0.016, 0.012, kw + 0.016), (kx, top + 0.009, kz), 0.004, 'keyboard')
    cols, rows, pitch_k = 15, 5, 0.0195

    def keys(u, v):
        fu, fv = (u / pitch_k) % 1.0, (v / (kd / rows)) % 1.0
        edge = min(fu, 1 - fu, fv, 1 - fv)
        return 0.0045 if edge > 0.11 else 0.0

    us = sorted({round(pitch_k * (i + f), 5) for i in range(cols) for f in (0.0, 0.10, 0.13, 0.87, 0.90)} | {round(pitch_k * cols, 5)})
    vs = sorted({round(kd / rows * (i + f), 5) for i in range(rows) for f in (0.0, 0.10, 0.13, 0.87, 0.90)} | {kd})
    relief(k, 'cap', (kx - kd / 2, top + 0.015, kz - cols * pitch_k / 2), UP, PX, us, vs, keys, 0.0, 'keycaps', flat=True, sharp=30)
    # Field folio, stylus, and the mug in its gimbal ring.
    bar(k, 'habLeather', (0.30, 0.022, 0.215), (2.23, top + 0.013, 0.50), 0.005, 'folio', yaw(9))
    bar(k, 'habLinen', (0.285, 0.016, 0.20), (2.232, top + 0.014, 0.50), 0.002, 'folio-leaves', yaw(9))
    bar(k, 'fabricOrange', (0.012, 0.0235, 0.218), (2.20, top + 0.0135, 0.52), 0.001, 'folio-band', yaw(9))
    k.tube('metal', [(2.42, top + 0.006, 0.30), (2.50, top + 0.006, 0.415)], 0.004, 8, 'stylus')
    mx, mz = 2.62, 0.86
    k.rev('metalDark', [(0.054, 0.0), (0.064, 0.005), (0.064, 0.020), (0.052, 0.026)], (mx, top, mz), UP, 28, 'mug-ring')
    k.rev('metal', [(0.0, 0.0), (0.038, 0.0), (0.042, 0.010), (0.043, 0.104), (0.039, 0.110), (0.035, 0.104), (0.034, 0.02)],
          (mx, top + 0.003, mz), UP, 28, 'mug')
    k.rev('rubber', [(0.043, 0.024), (0.046, 0.027), (0.046, 0.078), (0.043, 0.081)], (mx, top + 0.003, mz), UP, 28, 'mug-sleeve')
    k.tube('metal', [(mx, top + 0.090, mz + 0.043), (mx, top + 0.090, mz + 0.070), (mx, top + 0.036, mz + 0.070),
                     (mx, top + 0.036, mz + 0.043)], 0.006, 10, 'mug-handle')
    # Sample case at the forward end.
    bar(k, 'crateOrange', (0.24, 0.085, 0.17), (2.66, top + 0.0425, -0.55), 0.008, 'sample-case', yaw(-7))
    bar(k, 'metalDark', (0.245, 0.010, 0.175), (2.66, top + 0.060, -0.55), 0.003, 'case-seam', yaw(-7))
    for dz in (-0.05, 0.05):
        bar(k, 'metal', (0.008, 0.030, 0.022), (2.537 + 0.006 * dz, top + 0.058, -0.535 + dz), 0.002, 'case-catch', yaw(-7))
    # Task lamp on a two-link arm, clamped at the forward outboard corner.
    bx, bz = 2.84, -0.72
    k.rev('metalDark', [(0.0, 0.0), (0.050, 0.0), (0.050, 0.016), (0.022, 0.024), (0.022, 0.050), (0.0, 0.050)], (bx, top, bz), UP, 24, 'lamp-base')
    elbow, wrist = Vector((2.86, 1.20, -0.60)), Vector((2.58, 1.33, -0.36))
    for dz in (-0.011, 0.011):
        k.tube('metal', [(bx, top + 0.045, bz + dz), elbow + Vector((0, 0, dz))], 0.0055, 8, 'lamp-arm')
        k.tube('metal', [elbow + Vector((0, 0, dz)), wrist + Vector((0, 0, dz))], 0.0055, 8, 'lamp-arm')
    for p in (Vector((bx, top + 0.045, bz)), elbow, wrist):
        k.rev('metalDark', [(0.0, 0.0), (0.015, 0.0), (0.015, 0.040), (0.0, 0.040)], p - PZ * 0.020, PZ, 14, 'lamp-knuckle')
    head = yaw(-38) @ pitch(-14)
    hc = wrist + Vector((-0.085, -0.035, 0.065))
    bar(k, 'panelDark', (0.20, 0.030, 0.075), hc, 0.010, 'lamp-head', head, seg=3)
    bar(k, 'lampWarm', (0.17, 0.004, 0.050), hc + head @ Vector((0, -0.016, 0)), 0.001, 'lamp-lens', head)
    lamp_spot(hc + Vector((0, -0.03, 0)), 30, WARM, 115, 0.8, aim=(-0.35, -1, 0.25))
    # Shelves over the desk, either side of the equipment track.
    for za, zb, seed in ((z0, 0.30, 3), (0.50, z1, 11)):
        shelf(k, WALL - 0.036, 1.705, za, zb, -1, seed)
    for y in (1.64, 1.735):
        bar(k, 'habFrame', (0.020, 0.030, 3.44), (WALL - 0.028, y, (BERTH[0] + BERTH[1]) / 2), 0.004, 'shelf-rail')


def shelf(k, x_wall, y, za, zb, face, seed=0, depth=0.24, lamp=True, stock=True):
    """Walnut wall shelf on two brackets with a fiddle rail, lit from below."""
    zc, length = (za + zb) / 2, zb - za
    x = x_wall + face * depth / 2
    bar(k, 'habWood', (depth, 0.022, length), (x, y, zc), 0.005, 'shelf', seg=2, swap=True, lit=0.12)
    for z in (za + 0.07, zb - 0.07):
        bar(k, 'habFrame', (depth - 0.03, 0.012, 0.030), (x - face * 0.015, y - 0.017, z), 0.003, 'shelf-bracket')
        bar(k, 'habFrame', (0.012, 0.11, 0.030), (x_wall + face * 0.006, y - 0.066, z), 0.003, 'shelf-bracket')
    xf = x_wall + face * (depth - 0.012)
    fiddle(k, [(xf, y + 0.050, za + 0.01), (xf, y + 0.050, zb - 0.01)], posts=[(xf, y + 0.050, za + 0.01), (xf, y + 0.050, zc), (xf, y + 0.050, zb - 0.01)], drop=0.04)
    if lamp:
        bar(k, 'metalDark', (0.030, 0.008, length - 0.10), (x_wall + face * (depth - 0.05), y - 0.015, zc), 0.002, 'shelf-lamp-housing')
        bar(k, 'lampWarm', (0.016, 0.003, length - 0.14), (x_wall + face * (depth - 0.05), y - 0.020, zc), 0.001, 'shelf-lamp')
        lamp_strip((x_wall + face * (depth - 0.05), y - 0.026, zc), 20 * length, WARM, 0.016, length - 0.14, (face * 0.25, -1, 0))
    if stock:
        yt = y + 0.011
        split = za + length * 0.58
        books(k, x_wall + face * 0.02, yt, za + 0.03, split, face, seed)
        bar(k, 'metalDark', (0.12, 0.13, 0.004), (x_wall + face * 0.08, yt + 0.065, split + 0.004), 0.001, 'bookend')
        # Sample canisters and a lidded tin.
        z = split + 0.09
        for i in range(2):
            if z + 0.05 > zb - 0.02:
                break
            k.rev('metal', [(0.0, 0.0), (0.040, 0.0), (0.042, 0.006), (0.042, 0.120), (0.036, 0.128), (0.0, 0.128)],
                  (x_wall + face * 0.11, yt, z), UP, 22, 'canister')
            k.rev('paintYellow', [(0.0425, 0.050), (0.0435, 0.052), (0.0435, 0.078), (0.0425, 0.080)], (x_wall + face * 0.11, yt, z), UP, 22, 'canister-band')
            z += 0.105
        if z + 0.10 < zb - 0.02:
            bar(k, 'habBlanket', (0.17, 0.10, 0.15), (x_wall + face * 0.115, yt + 0.05, z + 0.06), 0.012, 'bin', seg=3)
            bar(k, 'habLeather', (0.004, 0.030, 0.05), (x_wall + face * 0.202, yt + 0.065, z + 0.06), 0.001, 'bin-tab')


# ---------------------------------------------------------------------- berth
ZA, ZB = BERTH[0] + 0.075, BERTH[1] - 0.075     # inner faces of the two partitions
BED_X = (-3.05, -1.85)
BED_Z = (-1.40, 0.80)
AISLE = -1.87                                   # aisle face of the berth joinery


def partition(k, z, x_in, height, faces):
    """Sandwich partition standing on the frame at z from the port wall to x_in."""
    x_out = -WALL - 0.02
    cx, length = (x_out + x_in) / 2, x_in - x_out
    bar(k, 'habFrame', (length, height, 0.094), (cx, height / 2, z), 0.004, 'partition-core')
    bar(k, 'habFrame', (0.060, height + 0.012, 0.150), (x_in - 0.006, height / 2 + 0.006, z), 0.010, 'partition-stile', seg=3)
    bar(k, 'habWood', (length - 0.04, 0.022, 0.150), (cx - 0.02, height + 0.011, z), 0.005, 'partition-cap', swap=False)
    bar(k, 'metalDark', (length, 0.10, 0.118), (cx, 0.05, z), 0.006, 'partition-kick')
    for side, spans in faces.items():
        N = PZ * side
        zf = z + side * 0.049
        for (xa, xb, ya, yb, kind) in spans:
            c = ((xa + xb) / 2, (ya + yb) / 2, zf)
            if kind == 'pad':
                cushion(k, 'habFabric', (c[0], c[1], zf - side * 0.002), N, UP, xb - xa, yb - ya, loft=0.026, channels=max(1, round((yb - ya) / 0.32)),
                        piping='habFabric', name='partition-pad')
            elif kind == 'wood':
                panel(k, 'habWood', c, N, UP, xb - xa, yb - ya, chamfer=0.003, depth=0.010, name='partition-veneer')
            else:
                panel(k, 'habPanel', c, N, UP, xb - xa, yb - ya, depth=0.010, name='partition-panel')
                for du in (-1, 1):
                    for dv in (-1, 1):
                        fastener(k, (c[0] + du * ((xb - xa) / 2 - 0.022), c[1] + dv * ((yb - ya) / 2 - 0.022), zf), N, 0.007)


def bedding(k):
    """Made bed: fitted sheet, a wool blanket turned down over a linen cuff,
    a pillow, and a folded throw across the foot."""
    x0, x1 = BED_X[0] + 0.035, BED_X[1] - 0.02
    z0, z1 = -0.80, BED_Z[1] - 0.03
    y_top = 0.612
    nx, nz = 24, 34

    def surface(u, v):
        edge_u, edge_v = min(u, 1.0 - u), min(v, 1.0 - v)
        falloff = math.sin(min(1.0, edge_u / .12) * math.pi * .5) * math.sin(min(1.0, edge_v / .10) * math.pi * .5)
        ripple = .012 * math.sin(u * 9.5 + v * 4.2) + .008 * math.cos(v * 14.0 - u * 5.0) + .005 * math.sin((u + v) * 18.0)
        cuff = .024 * math.exp(-((v - .06) / .05) ** 2)
        drop = -.075 * max(0.0, (u - .92) / .08) ** 1.6
        return y_top + .034 * falloff + ripple * falloff + cuff + drop

    grid = [[(x0 + (x1 - x0) * ix / nx, surface(ix / nx, iz / nz), z0 + (z1 - z0) * iz / nz) for ix in range(nx + 1)]
            for iz in range(nz + 1)]
    quads = [[grid[iz][ix], grid[iz][ix + 1], grid[iz + 1][ix + 1], grid[iz + 1][ix]] for iz in range(nz) for ix in range(nx)]
    blanket = k.quads('habBlanket', quads, away=(-2.45, -4, 0), name='blanket')
    solid = blanket.modifiers.new('loft', 'SOLIDIFY')
    solid.thickness = .022
    apply_modifiers(blanket)
    for f in blanket.data.polygons:
        f.use_smooth = True
    box_uv(blanket)
    bar(k, 'habLinen', (x1 - x0 - 0.02, .036, .22), ((x0 + x1) / 2, .628, -0.86), .016, 'sheet-cuff', seg=3)
    # Pillow.
    px, pz = 18, 12
    pgrid = []
    for iz in range(pz + 1):
        v = iz / pz
        row = []
        for ix in range(px + 1):
            u = ix / px
            dome = math.sin(u * math.pi) ** .6 * math.sin(v * math.pi) ** .6
            dimple = -.020 * math.exp(-((u - .5) / .24) ** 2 - ((v - .5) / .28) ** 2)
            row.append((-2.86 + .80 * u, .606 + .105 * dome + dimple, -1.34 + .42 * v))
        pgrid.append(row)
    pquads = [[pgrid[iz][ix], pgrid[iz][ix + 1], pgrid[iz + 1][ix + 1], pgrid[iz + 1][ix]] for iz in range(pz) for ix in range(px)]
    pillow = k.quads('habLinen', pquads, away=(-2.45, -4, -1.1), name='pillow')
    psolid = pillow.modifiers.new('loft', 'SOLIDIFY')
    psolid.thickness = .016
    apply_modifiers(pillow)
    for f in pillow.data.polygons:
        f.use_smooth = True
    box_uv(pillow)
    # Folded throw across the foot, following the blanket and falling over the lee rail.
    for layer, (za, zb) in enumerate(((0.28, 0.66), (0.31, 0.63))):
        tu, tv = 26, 8
        rows = []
        for iz in range(tv + 1):
            t = iz / tv
            z = za + (zb - za) * t
            row = []
            for ix in range(tu + 1):
                u = 0.04 + 0.96 * ix / tu
                lift = 0.014 + layer * 0.017 + 0.004 * math.sin(u * 23.0 + layer * 2.0) * math.sin(t * math.pi)
                lift += 0.006 * math.sin(t * math.pi) ** 0.5
                row.append((x0 + (x1 - x0) * u, surface(u, (z - z0) / (z1 - z0)) + lift, z + 0.012 * math.sin(u * 5.0 + layer)))
            rows.append(row)
        tq = [[rows[iz][ix], rows[iz][ix + 1], rows[iz + 1][ix + 1], rows[iz + 1][ix]] for iz in range(tv) for ix in range(tu)]
        throw = k.quads('habThrow', tq, away=(-2.45, -4, 0.47), name='throw')
        tsolid = throw.modifiers.new('loft', 'SOLIDIFY')
        tsolid.thickness = .015
        apply_modifiers(throw)
        for f in throw.data.polygons:
            f.use_smooth = True
        box_uv(throw)


def berth(k):
    """Port sleeping berth between two frames: a walnut-fronted base with two
    drawers, leather bolsters round the mattress, a lit niche in the back
    wall, lockers overhead and a privacy curtain stowed at the foot."""
    from .expedition_trim import print_plate
    # Partitions. The forward one runs on past the berth as a screen beside the stair.
    partition(k, BERTH[0], -0.80, 2.20, {
        1: [(-1.83, -0.86, 0.14, 0.86, 'panel'), (-1.83, -0.86, 0.975, 2.16, 'wood')],
        -1: [(-3.33, -2.10, 0.14, 0.86, 'panel'), (-2.09, -0.86, 0.14, 0.86, 'panel'),
             (-3.33, -2.10, 0.975, 2.16, 'pad'), (-2.09, -0.86, 0.975, 2.16, 'pad')],
    })
    partition(k, BERTH[1], -1.69, 2.20, {
        1: [(-3.33, -1.75, 0.14, 0.86, 'panel'), (-3.33, -1.75, 0.975, 2.16, 'pad')],
        -1: [(-3.33, -1.92, 0.14, 2.16, 'pad')],
    })
    for z in BERTH:
        # Each partition carries on up to the overhead lockers inside the berth's width.
        bar(k, 'habFrame', (WALL + AISLE + 0.02, 0.30, 0.094), ((-WALL + AISLE) / 2, 2.31, z), 0.004, 'partition-head')
    # Head partition, berth side: pad, chart, reading lamp, climate panel.
    cushion(k, 'habFabric', (-2.615, 1.50, ZA - 0.026), PZ, UP, 1.43, 1.74, loft=0.026, channels=5, piping='habFabric', name='berth-head-pad')
    bar(k, 'habFrame', (1.00, 0.50, 0.020), (-2.52, 1.60, ZA + 0.006), 0.006, 'chart-frame')
    print_plate(k, (-2.52, 1.60, ZA + 0.0165), (1, 0, 0), (0, 1, 0), 0.95, 0.455, .5, .999)
    bar(k, 'metalDark', (0.11, 0.13, 0.022), (-1.99, 1.05, ZA + 0.008), 0.006, 'lamp-plate')
    k.tube('metal', [(-1.99, 1.05, ZA + 0.015), (-1.99, 1.05, ZA + 0.085), (-1.99, 1.00, ZA + 0.115)], 0.010, 12, 'lamp-arm')
    k.begin('bunk-lamp-0', (-1.99, 1.00, ZA + 0.115))
    k.box('metalDark', (.20, .050, .072), (-1.99, 1.00, ZA + 0.115), bevel=.010)
    k.box('lampWarm', (.17, .018, .050), (-1.99, .974, ZA + 0.115), bevel=.005)
    k.end()
    bar(k, 'metalDark', (0.20, 0.12, 0.016), (-3.12, 1.62, ZA + 0.006), 0.005, 'climate-panel')
    bar(k, 'panelDark', (0.14, 0.050, 0.004), (-3.12, 1.64, ZA + 0.015), 0.002, 'climate-display')
    for i, key in enumerate(('btnGreen', 'btnAmber')):
        bar(k, key, (0.022, 0.012, 0.004), (-3.17 + i * 0.045, 1.585, ZA + 0.015), 0.002, 'climate-key')
    k.label('CLIMATE', 0.012, (-3.07, 1.581, ZA + 0.0145), (1, 0, 0), (0, 1, 0), 'decalLight')
    # Forward partition, aisle screen: handhold, notes pocket, deck placard.
    for y in (0.93, 1.42):
        bar(k, 'metalDark', (0.10, 0.060, 0.016), (-0.985, y, ZA + 0.006), 0.005, 'handhold-foot')
    k.tube('metal', [(-0.985, 0.93, ZA + 0.010), (-0.985, 0.93, ZA + 0.070), (-0.985, 1.42, ZA + 0.070), (-0.985, 1.42, ZA + 0.010)], 0.015, 14, 'handhold')
    bar(k, 'habLeather', (0.40, 0.26, 0.010), (-1.42, 1.18, ZA + 0.006), 0.004, 'notes-pocket')
    bar(k, 'habLeather', (0.40, 0.17, 0.030), (-1.42, 1.125, ZA + 0.022), 0.008, 'notes-pocket', seg=3)
    bar(k, 'habLinen', (0.30, 0.20, 0.010), (-1.43, 1.24, ZA + 0.020), 0.002, 'notes')
    bar(k, 'fabricOrange', (0.22, 0.20, 0.008), (-1.39, 1.25, ZA + 0.030), 0.002, 'notebook')
    placard(k, 'CREW  BERTH  01', (-1.42, 1.86, ZA + 0.0045), PZ, UP, 0.016)
    # Berth base: carcass on a recessed plinth, two walnut drawers to the aisle, a raised lee rail.
    bx, bz = (BED_X[0] + BED_X[1]) / 2, (BED_Z[0] + BED_Z[1]) / 2
    bar(k, 'habCabinet', (BED_X[1] - BED_X[0], 0.31, BED_Z[1] - BED_Z[0]), (bx, 0.235, bz), 0.006, 'berth-base', lit=0.16)
    bar(k, 'metalDark', (BED_X[1] - BED_X[0] - 0.06, 0.08, BED_Z[1] - BED_Z[0] - 0.04), (bx - 0.03, 0.04, bz), 0.004, 'berth-plinth')
    toe_light(k, (BED_X[1] - 0.030, 0.072, bz), BED_Z[1] - BED_Z[0] - 0.10, (0.6, -1, 0))
    half = (BED_Z[1] - BED_Z[0]) / 2
    for i, card in enumerate(('KIT', 'LINEN')):
        drawer(k, 'habWood', (BED_X[1] + 0.020, 0.235, BED_Z[0] + half * (i + 0.5)), PX, half - 0.014, 0.262, 'flush', card)
    bar(k, 'habWood', (0.040, 0.085, BED_Z[1] - BED_Z[0]), (BED_X[1] + 0.002, 0.432, bz), 0.012, 'lee-rail', seg=3)
    bar(k, 'habWood', (BED_X[1] - BED_X[0], 0.085, 0.040), (bx, 0.432, BED_Z[1] - 0.018), 0.012, 'foot-rail', seg=3)
    bar(k, 'habLinen', (BED_X[1] - BED_X[0] - 0.07, 0.20, BED_Z[1] - BED_Z[0] - 0.06), (bx - 0.015, 0.495, bz - 0.01), 0.05, 'mattress', seg=3, lit=0.2)
    bedding(k)
    # Bedside locker between the pillow and the head partition, with a walnut top.
    hz0, hz1 = ZA, BED_Z[0]
    hzc, hl = (hz0 + hz1) / 2, hz1 - hz0
    bar(k, 'habCabinet', (BED_X[1] - BED_X[0], 0.53, hl), (bx, 0.345, hzc), 0.006, 'bedside-locker', lit=0.16)
    bar(k, 'metalDark', (BED_X[1] - BED_X[0] - 0.06, 0.08, hl - 0.02), (bx - 0.03, 0.04, hzc), 0.004, 'bedside-plinth')
    bar(k, 'habWood', (BED_X[1] - BED_X[0] + 0.03, 0.024, hl), (bx + 0.012, 0.622, hzc), 0.006, 'bedside-top', swap=False, lit=0.10)
    cabinet_door(k, 'habWood', (BED_X[1] + 0.020, 0.345, hzc), PX, hl - 0.014, 0.50, 'flush', -1)
    k.rev('metal', [(0.0, 0.0), (0.034, 0.0), (0.036, 0.008), (0.036, 0.088), (0.032, 0.094), (0.029, 0.088), (0.028, 0.012)],
          (-2.02, 0.634, hzc + 0.02), UP, 22, 'bedside-cup')
    bar(k, 'habLeather', (0.15, 0.022, 0.21), (-2.36, 0.645, hzc), 0.004, 'bedside-book', yaw(14))
    bar(k, 'habLinen', (0.14, 0.018, 0.20), (-2.362, 0.646, hzc), 0.001, 'bedside-book', yaw(14))
    # Back wall of the berth: leather bolsters, a lit walnut niche, pads above.
    xw = -WALL - 0.010
    ny0, ny1, depth = 1.31, 1.69, 0.13
    nz0, nz1 = ZA + 0.42, ZB - 0.42
    nzc, nl = (nz0 + nz1) / 2, nz1 - nz0
    xk = xw - 0.020
    for (ya, yb, za, zb) in ((0.0, ny0, ZA, ZB), (ny1, 2.47, ZA, ZB), (ny0, ny1, ZA, nz0), (ny0, ny1, nz1, ZB)):
        plate(k, 'rubber', [(xk, ya, zb), (xk, ya, za), (xk, yb, za), (xk, yb, zb)], 'berth-backing')
    span = ZB - ZA
    for i in range(3):
        w = span / 3
        cushion(k, 'habLeather', (xw, 0.95, ZA + w * (i + 0.5)), PX, UP, w - 0.012, 0.66, loft=0.050, edge=0.05, channels=5, across=True,
                piping='habLeather', name='bolster', tint=0.5 + 0.2 * math.sin(i * 2.1))
    # Niche: a walnut box let into the wall, its mouth framed by the surrounding band.
    xb = -WALL - depth
    for (ya, yb, za, zb, N, V, nm) in (
            (ny0, ny1, nz0, nz1, PX, UP, 'niche-back'),):
        panel(k, 'habWood', (xb, (ya + yb) / 2, (za + zb) / 2), N, V, zb - za, yb - ya, step=0.07, chamfer=0.0, depth=0.0, name=nm)
    relief(k, 'habWood', (xb, ny0, nz0), UP, PX, ticks(nl, 0.07), ticks(depth + 0.016, 0.05), None, 0.0, 'niche-sill')
    relief(k, 'habWood', (xb, ny1, nz1), (0, -1, 0), PX, ticks(nl, 0.12), ticks(depth + 0.016, 0.07), None, 0.0, 'niche-head')
    relief(k, 'habWood', (xb, ny1, nz0), PZ, PX, ticks(ny1 - ny0, 0.10), ticks(depth + 0.016, 0.07), None, 0.0, 'niche-cheek')
    relief(k, 'habWood', (xb, ny0, nz1), NZ, PX, ticks(ny1 - ny0, 0.10), ticks(depth + 0.016, 0.07), None, 0.0, 'niche-cheek')
    for (ya, yb, za, zb) in ((1.295, ny0 - 0.004, ZA + 0.012, ZB - 0.012), (ny1 + 0.004, 1.74, ZA + 0.012, ZB - 0.012),
                             (ny0, ny1, ZA + 0.012, nz0 - 0.004), (ny0, ny1, nz1 + 0.004, ZB - 0.012)):
        panel(k, 'habWood', (-WALL + 0.004, (ya + yb) / 2, (za + zb) / 2), PX, UP, zb - za, yb - ya, chamfer=0.003, depth=0.012, name='niche-band')
    bar(k, 'lampWarm', (0.010, 0.004, nl - 0.10), (-WALL - 0.03, ny1 - 0.004, nzc), 0.001, 'niche-lamp')
    lamp_strip((-WALL - 0.03, ny1 - 0.012, nzc), 9 * nl, WARM, 0.010, nl - 0.10, (-0.2, -1, 0))
    fiddle(k, [(-WALL - 0.004, ny0 + 0.045, nz0 + 0.01), (-WALL - 0.004, ny0 + 0.045, nz1 - 0.01)],
           posts=[(-WALL - 0.004, ny0 + 0.045, nz0 + 0.01), (-WALL - 0.004, ny0 + 0.045, nzc), (-WALL - 0.004, ny0 + 0.045, nz1 - 0.01)], drop=0.045)
    books(k, xb + 0.004, ny0, nz0 + 0.04, nz0 + 0.62, 1, 5, depth=0.115)
    k.rev('metal', [(0.0, 0.0), (0.034, 0.0), (0.036, 0.006), (0.036, 0.10), (0.030, 0.108), (0.0, 0.108)], (xb + 0.07, ny0, nz1 - 0.16), UP, 20, 'niche-flask')
    bar(k, 'habBlanket', (0.10, 0.07, 0.20), (xb + 0.062, ny0 + 0.035, nz1 - 0.44), 0.010, 'niche-case', seg=3)
    w = span / 2
    for i in range(2):
        cushion(k, 'habFabric', (xw, 2.085, ZA + w * (i + 0.5)), PX, UP, w - 0.012, 0.66, loft=0.026, channels=2, piping='habFabric', name='berth-pad')
    # Foot partition, berth side: coat hooks in the dressing space.
    for i in range(3):
        k.rev('metal', [(0.0, 0.0), (0.012, 0.0), (0.012, 0.004), (0.005, 0.008), (0.005, 0.034), (0.011, 0.040), (0.0, 0.044)],
              (-2.25 - i * 0.30, 1.78, ZB), NZ, 14, 'coat-hook')
    # Overhead lockers: a soffit over the berth, two lift-up doors to the aisle.
    sy0, sy1 = 2.46, CEIL_Y - 0.004
    bar(k, 'habCabinet', (WALL + AISLE - 0.02, sy1 - sy0, BERTH[1] - BERTH[0] - 0.02), ((-WALL + AISLE) / 2 - 0.01, (sy0 + sy1) / 2, (BERTH[0] + BERTH[1]) / 2),
        0.008, 'overhead-carcass', lit=0.2)
    cushion(k, 'habHeadliner', ((-WALL + AISLE) / 2 - 0.02, sy0 - 0.001, (ZA + ZB) / 2), (0, -1, 0), NZ, WALL + AISLE - 0.16, ZB - ZA - 0.05,
            loft=0.012, edge=0.022, step=0.13, name='berth-soffit')
    half = (BERTH[1] - BERTH[0]) / 2
    for i, text in enumerate(('STOWAGE  /  01', 'STOWAGE  /  02')):
        c = Vector((AISLE + 0.002, (sy0 + sy1) / 2 + 0.005, BERTH[0] + half * (i + 0.5)))
        bar(k, 'habCabinet', (0.022, sy1 - sy0 - 0.05, half - 0.05), c - PX * 0.011, 0.005, 'overhead-door', lit=0.16)
        bar(k, 'habWood', (0.006, 0.050, half - 0.05), c + Vector((0.001, -(sy1 - sy0) / 2 + 0.050, 0)), 0.002, 'overhead-inlay')
        latch(k, c + Vector((0.0005, -0.05, 0)), PX, UP)
        k.label(text, 0.022, c + Vector((0.001, 0.10, 0)), (0, 0, -1), (0, 1, 0), 'decalLight')
        for dz in (-1, 1):
            hinge(k, c + Vector((0.004, (sy1 - sy0) / 2 - 0.028, dz * (half / 2 - 0.16))), PZ, 0.07)
    # Reading strip under the soffit along the back wall, and the curtain track at its aisle edge.
    bar(k, 'metalDark', (0.050, 0.016, 2.30), (-3.16, sy0 - 0.012, -0.20), 0.003, 'soffit-lamp-housing')
    bar(k, 'lampWarm', (0.030, 0.004, 2.20), (-3.16, sy0 - 0.021, -0.20), 0.001, 'soffit-lamp')
    lamp_strip((-3.16, sy0 - 0.030, -0.20), 60, WARM, 0.030, 2.20, (0.35, -1, 0))
    curtain(k, sy0)


def curtain(k, soffit):
    """Privacy curtain on a track under the soffit, drawn back to the stanchion
    at the foot of the bed and held by a strap. It stays over the bed's
    footprint: the dressing space beyond the foot is open to walk into."""
    x = AISLE - 0.035
    bar(k, 'metalDark', (0.036, 0.030, ZB - ZA - 0.04), (x, soffit - 0.016, (ZA + ZB) / 2), 0.005, 'curtain-track')
    bar(k, 'rubber', (0.010, 0.004, ZB - ZA - 0.08), (x, soffit - 0.0315, (ZA + ZB) / 2), 0.001, 'track-slot')
    top = soffit - 0.075
    post = BED_Z[1] - 0.022
    bar(k, 'habFrame', (0.044, soffit - 0.474, 0.044), (x, (soffit + 0.474) / 2, post), 0.008, 'berth-stanchion', seg=3)
    z0, width = 0.13, 0.625
    rings, ny, n = [], 26, 72
    for i in range(n + 1):
        u = i / n
        z = z0 + width * u
        pleat = math.cos(math.tau * 5.5 * u) + .22 * math.sin(math.tau * 11 * u)
        row = []
        for iy in range(ny + 1):
            t = iy / ny
            y = top - (top - 0.74) * t           # the hem clears the made bed
            gather = math.exp(-((y - 1.30) / .20) ** 2)
            amp = .048 * (.45 + .55 * t) * (1.0 - .68 * gather)
            dx = amp * pleat - .040 * t * (1.0 - .5 * gather)
            dz = (1.0 - u) * .22 * gather + .016 * t * math.sin(u * 8.0)
            row.append((x + dx, y, z + dz))
        rings.append(row)
    quads = [[rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1]] for i in range(n) for j in range(ny)]
    cloth = k.quads('habBlanket', quads, toward=(0, 1.4, 1), name='berth-curtain')
    solid = cloth.modifiers.new('weave', 'SOLIDIFY')
    solid.thickness = .004
    apply_modifiers(cloth)
    for f in cloth.data.polygons:
        f.use_smooth = True
    box_uv(cloth)
    for i in range(6):
        z = z0 + 0.02 + width * i / 5.3
        bar(k, 'metal', (.014, .050, .018), (x, top + 0.022, z), .003, 'curtain-glide')
    belt = [(-1.90, 1.30, post - 0.02), (-1.85, 1.29, .595), (-1.86, 1.29, .215), (-1.93, 1.29, .155), (-2.00, 1.29, .275),
            (-1.99, 1.29, .655), (-1.92, 1.30, post - 0.02)]
    bq = [[(a[0], a[1] - .018, a[2]), (b[0], b[1] - .018, b[2]), (b[0], b[1] + .018, b[2]), (a[0], a[1] + .018, a[2])] for a, b in zip(belt, belt[1:])]
    strap = k.quads('habLeather', bq, away=(-1.92, 1.30, 0.435), name='curtain-tieback')
    ssol = strap.modifiers.new('thick', 'SOLIDIFY')
    ssol.thickness = .005
    apply_modifiers(strap)
    box_uv(strap)
    bar(k, 'metalDark', (.07, .06, .020), (-1.91, 1.30, post - 0.030), .005, 'tieback-cleat')


# --------------------------------------------------------------------- galley
def galley(k):
    """Starboard galley: base units under a pressed steel counter (sink and
    hob), a steel splashback with a utility rail, lockers overhead with a
    warm task light under them, and a hot-drinks unit on the counter."""
    from .expedition_trim import wash_counter
    front, z0, z1 = 2.20, 2.33, 4.31
    zc = (z0 + z1) / 2
    # Carcass and plinth.
    # The carcass stops under the sink bowl, which hangs 0.19 m below the counter.
    bar(k, 'habCabinet', (WALL - front - 0.022, 0.695, z1 - z0), ((WALL + front) / 2 + 0.011, 0.4475, zc), 0.006, 'galley-carcass', lit=0.16)
    bar(k, 'habCabinet', (0.016, 0.14, z1 - z0), (front + 0.030, 0.862, zc), 0.003, 'galley-apron')
    bar(k, 'metalDark', (WALL - front - 0.09, 0.10, z1 - z0 - 0.04), ((WALL + front) / 2 + 0.045, 0.05, zc), 0.004, 'galley-plinth')
    toe_light(k, (front + 0.055, 0.092, zc), z1 - z0 - 0.10, (-0.6, -1, 0))
    for z in (z0 - 0.012, z1 + 0.012):
        bar(k, 'habCabinet', (WALL - front + 0.01, 0.99, 0.024), ((WALL + front) / 2 - 0.005, 0.495, z), 0.005, 'galley-gable', lit=0.16)
    # Fronts: under-sink door, a drawer stack, the cold store.
    cabinet_door(k, 'habCabinet', (front, 0.515, 2.83), NX, 0.93, 0.80, 'bar', 1, 'WATER  RECLAIM', vents=6)
    for (ya, yb), card in (((0.735, 0.915), 'CUTLERY'), ((0.535, 0.725), 'DRY'), ((0.115, 0.525), 'PANS')):
        drawer(k, 'habCabinet', (front, (ya + yb) / 2, 3.545), NX, 0.47, yb - ya, 'bar', card)
    bar(k, 'metal', (0.020, 0.80, 0.50), (front - 0.010, 0.515, 4.045), 0.005, 'cold-store-door', lit=0.16)
    bar_pull(k, (front - 0.020, 0.74, 4.045), NX, PZ, 0.36, 0.034)
    bar(k, 'panelDark', (0.004, 0.040, 0.11), (front - 0.021, 0.86, 4.20), 0.002, 'cold-store-display')
    bar(k, 'lampGuide', (0.002, 0.008, 0.050), (front - 0.0235, 0.86, 4.20), 0.0, 'cold-store-readout')
    k.label('COLD  STORE', 0.020, (front - 0.0205, 0.60, 4.045), (0, 0, 1), (0, 1, 0), 'decal')
    for dy in (0.20, 0.83):
        hinge(k, (front - 0.012, dy, 4.30), UP, 0.06)
    # Counter with its sink, and a walnut fiddle along the aisle edge.
    wash_counter(k)
    bar(k, 'habWood', (0.030, 0.050, z1 - z0 + 0.06), (front - 0.062, 0.985, zc), 0.010, 'counter-fiddle', seg=3)
    bar(k, 'metalDark', (.50, .012, .46), (2.66, 1.001, 3.88), .006, 'hob')
    for rr in (.105, .150):
        k.rev('metal', [(rr, 0), (rr, .0015), (rr - .002, .0015)], (2.66, 1.007, 3.88), UP, 48, 'hob-ring')
    for i in range(4):
        k.rev('lampGuide' if i == 0 else 'metal', [(0.006, 0.0), (0.0, 0.0)], (2.47, 1.0075, 3.74 + i * 0.045), UP, 10, 'hob-key')
    # Splashback: brushed steel to the underside of the lockers, with a utility rail.
    x_back = 3.150
    panel(k, 'habPanel', (WALL - 0.004, 1.635, zc), NX, UP, z1 - z0, 0.40, name='galley-upper-panel')
    bar(k, 'metal', (0.012, 0.43, z1 - z0), (x_back, 1.205, zc), 0.004, 'splashback', lit=0.12)
    # Service chase behind the counter; its top is a ledge with a fiddle.
    bar(k, 'habCabinet', (WALL - x_back, 0.50, z1 - z0), ((WALL + x_back) / 2 + 0.006, 1.17, zc), 0.006, 'service-chase')
    bar(k, 'habWood', (WALL - x_back + 0.02, 0.022, z1 - z0), ((WALL + x_back) / 2 - 0.004, 1.431, zc), 0.005, 'galley-ledge', swap=True, lit=0.10)
    fiddle(k, [(x_back + 0.004, 1.482, z0 + 0.01), (x_back + 0.004, 1.482, z1 - 0.01)],
           posts=[(x_back + 0.004, 1.482, z0 + 0.01), (x_back + 0.004, 1.482, zc), (x_back + 0.004, 1.482, z1 - 0.01)], drop=0.04)
    for z, r, h, key in ((2.52, 0.040, 0.13, 'metal'), (2.62, 0.034, 0.11, 'habLinen'), (2.71, 0.034, 0.11, 'crateOrange'),
                         (3.30, 0.045, 0.17, 'metal'), (4.08, 0.038, 0.12, 'habLinen')):
        k.rev(key, [(0.0, 0.0), (r, 0.0), (r + 0.002, 0.006), (r + 0.002, h * 0.86), (r * 0.8, h * 0.9), (r * 0.8, h), (0.0, h)],
              (3.265, 1.442, z), UP, 20, 'ledge-jar')
    bar(k, 'habWood', (0.012, 0.24, 0.30), (3.355, 1.565, 3.66), 0.004, 'chopping-board')
    k.tube('metal', [(x_back - 0.035, 1.33, z0 + 0.20), (x_back - 0.035, 1.33, z1 - 0.20)], 0.007, 10, 'utility-rail')
    for z in (z0 + 0.20, zc, z1 - 0.20):
        k.tube('metalDark', [(x_back - 0.006, 1.33, z), (x_back - 0.035, 1.33, z)], 0.005, 8, 'rail-post')
    for i, z in enumerate((2.62, 2.74, 2.86)):
        # Utensils hanging from the rail.
        k.tube('metal', [(x_back - 0.035, 1.325, z), (x_back - 0.045, 1.30, z), (x_back - 0.030, 1.285, z)], 0.0025, 6, 'rail-hook')
        k.tube('metal', [(x_back - 0.030, 1.29, z), (x_back - 0.022, 1.13 - i * 0.012, z)], 0.004, 8, 'utensil')
        bar(k, 'metal', (0.004, 0.060, 0.045 - i * 0.008), (x_back - 0.020, 1.095 - i * 0.012, z), 0.002, 'utensil-head')
    socket(k, (x_back - 0.006, 1.14, 3.36), NX, UP)
    placard(k, 'GALLEY  /  THERMAL', (x_back - 0.006, 1.365, 3.72), NX, UP, 0.012)
    # Hot-drinks unit at the aft end of the counter.
    hx, hz = 2.98, 4.10
    bar(k, 'panelDark', (0.30, 0.34, 0.26), (hx, 1.168, hz), 0.016, 'brewer', seg=3)
    bar(k, 'metal', (0.012, 0.30, 0.22), (hx - 0.152, 1.175, hz), 0.004, 'brewer-face')
    bar(k, 'rubber', (0.004, 0.10, 0.16), (hx - 0.159, 1.115, hz), 0.004, 'brewer-bay')
    k.rev('metal', [(0.0, 0.0), (0.022, 0.0), (0.022, 0.028), (0.008, 0.036), (0.008, 0.050)], (hx - 0.185, 1.215, hz), (0, -1, 0), 16, 'brewer-spout')
    k.tube('metal', [(hx - 0.150, 1.200, hz), (hx - 0.185, 1.200, hz)], 0.010, 10, 'brewer-arm')
    bar(k, 'metalDark', (0.11, 0.012, 0.18), (hx - 0.20, 1.004, hz), 0.004, 'drip-tray')
    for i in range(6):
        bar(k, 'metal', (0.10, 0.003, 0.004), (hx - 0.20, 1.011, hz - 0.070 + i * 0.028), 0.001, 'drip-grid')
    for i, key in enumerate(('btnGreen', 'btnWhite', 'btnAmber')):
        k.rev(key, [(0.008, 0.0), (0.008, 0.002), (0.0, 0.002)], (hx - 0.158, 1.295, hz - 0.06 + i * 0.06), NX, 12, 'brewer-key')
    k.rev('habLinen', [(0.0, 0.0), (0.034, 0.0), (0.040, 0.070), (0.036, 0.070), (0.031, 0.006)], (hx - 0.20, 1.012, hz), UP, 20, 'cup')
    # Overhead lockers.
    oy0, oy1, of = 1.84, 2.262, 2.62
    bar(k, 'habCabinet', (WALL - of - 0.004, oy1 - oy0, z1 - z0), ((WALL + of) / 2 - 0.002, (oy0 + oy1) / 2, zc), 0.008, 'galley-overhead', lit=0.16)
    third = (z1 - z0) / 3
    for i, text in enumerate(('GALLEY  /  01', 'PROVISIONS', 'MESS  KIT')):
        c = Vector((of, (oy0 + oy1) / 2, z0 + third * (i + 0.5)))
        bar(k, 'habCabinet', (0.020, oy1 - oy0 - 0.012, third - 0.010), c + Vector((-0.010, 0, 0)), 0.005, 'overhead-door', lit=0.16)
        bar(k, 'habWood', (0.006, 0.046, third - 0.010), c + Vector((-0.0215, -(oy1 - oy0) / 2 + 0.036, 0)), 0.002, 'overhead-inlay')
        latch(k, c + Vector((-0.0205, -0.03, 0)), NX, UP)
        k.label(text, 0.020, c + Vector((-0.0208, 0.085, 0)), (0, 0, 1), (0, 1, 0), 'decalLight')
        for dz in (-1, 1):
            hinge(k, c + Vector((-0.022, (oy1 - oy0) / 2 - 0.02, dz * (third / 2 - 0.10))), PZ, 0.06)
    bar(k, 'metalDark', (0.050, 0.014, z1 - z0 - 0.16), (of + 0.14, oy0 - 0.008, zc), 0.003, 'task-lamp-housing')
    bar(k, 'lampWarm', (0.030, 0.004, z1 - z0 - 0.22), (of + 0.14, oy0 - 0.016, zc), 0.001, 'task-lamp')
    lamp_strip((of + 0.14, oy0 - 0.024, zc), 30 * (z1 - z0), WARM, 0.030, z1 - z0 - 0.22, (0.1, -1, 0))


# ---------------------------------------------------------------- lounge wall
def jump_seat(k, z):
    """Crew jump seat folded against the port wall: leather pan on a tube
    frame, hinged at the dado rail, with its release strap."""
    x = -WALL
    for dz in (-0.21, 0.21):
        k.tube('metalDark', [(x + 0.02, 0.20, z + dz), (x + 0.085, 0.24, z + dz), (x + 0.085, 0.80, z + dz), (x + 0.02, 0.84, z + dz)], 0.012, 10, 'seat-frame')
        bar(k, 'metalDark', (0.030, 0.060, 0.050), (x + 0.018, 0.84, z + dz), 0.006, 'seat-hinge')
    k.tube('metalDark', [(x + 0.085, 0.27, z - 0.21), (x + 0.085, 0.27, z + 0.21)], 0.010, 10, 'seat-frame')
    cushion(k, 'habFabric', (x + 0.098, 0.54, z), PX, UP, 0.40, 0.50, loft=0.036, edge=0.04, channels=3, piping='habLeather', name='seat-pan')
    bar(k, 'fabricOrange', (0.004, 0.11, 0.030), (x + 0.134, 0.845, z), 0.001, 'seat-strap')
    bar(k, 'habFrame', (0.016, 0.56, 0.48), (x + 0.020, 1.30, z), 0.005, 'backrest-plate')
    cushion(k, 'habFabric', (x + 0.028, 1.30, z), PX, UP, 0.42, 0.50, loft=0.040, edge=0.04, channels=3, piping='habLeather', name='seat-backrest')
    placard(k, 'JUMP  SEAT', (x + 0.004, 0.905, z), PX, UP, 0.010)


def lounge_wall(k):
    """Port side aft of the berth: two folding jump seats, then a book wall."""
    for z in (2.13, 3.00):
        jump_seat(k, z)
    za, zb = 3.546, 5.254
    for a, b in ((za, (za + zb) / 2 - 0.003), ((za + zb) / 2 + 0.003, zb)):
        panel(k, 'habWood', (-WALL, (SOFT[0] + SOFT[1]) / 2, (a + b) / 2), PX, UP, b - a, SOFT[1] - SOFT[0], chamfer=0.003, name='book-wall')
    for y, seed in ((1.20, 21), (1.62, 37)):
        shelf(k, -WALL + 0.002, y, 3.60, 4.74, 1, seed, depth=0.22, lamp=(y > 1.5))


# ------------------------------------------------------------------ bulkheads
def forward_bulkhead(k):
    """Forward bulkhead either side of the stair: the habitation power
    distribution unit to starboard, fire and medical stowage to port."""
    z = FWD + 0.012
    # Power distribution unit: enclosure, hinged cover with a window on the breakers, conduits to the overhead.
    cx, cy, w, h, d = 2.20, 1.52, 0.82, 0.98, 0.085
    bar(k, 'equipment-enamel', (w, h, d), (cx, cy, z + d / 2), 0.010, 'pdu', lit=0.2)
    zf = z + d
    bar(k, 'panelDark', (w - 0.07, h - 0.07, 0.010), (cx, cy, zf + 0.004), 0.006, 'pdu-cover', lit=0.2)
    zc = zf + 0.009
    bar(k, 'rubber', (0.60, 0.20, 0.004), (cx, cy + 0.22, zc), 0.006, 'pdu-window')
    for row in range(2):
        for i in range(10):
            bx = cx - 0.252 + i * 0.056
            by = cy + 0.265 - row * 0.095
            bar(k, 'metalDark', (0.036, 0.062, 0.006), (bx, by, zc + 0.003), 0.003, 'breaker')
            on = (i * 7 + row * 3) % 9 != 0
            bar(k, 'metal' if on else 'paintYellow', (0.014, 0.024, 0.010), (bx, by + (0.010 if on else -0.010), zc + 0.009), 0.003, 'breaker-toggle')
    for i, key in enumerate(('btnGreen', 'btnGreen', 'btnAmber', 'btnGreen')):
        k.rev(key, [(0.007, 0.0), (0.007, 0.003), (0.0, 0.004)], (cx - 0.25 + i * 0.05, cy + 0.385, zc), PZ, 12, 'pdu-lamp')
    k.label('HAB  /  POWER', 0.030, (cx + 0.12, cy + 0.372, zc + 0.0005), (1, 0, 0), (0, 1, 0), 'decalLight')
    k.label('PDU - 2      28 VDC  /  115 VAC', 0.012, (cx, cy + 0.055, zc + 0.0005), (1, 0, 0), (0, 1, 0), 'decalLight')
    grille(k, (cx, cy - 0.30, zc + 0.003), PZ, UP, 0.56, 0.16, 7, 'metalDark', 0.012)
    bar(k, 'paintYellow', (0.20, 0.060, 0.002), (cx - 0.20, cy - 0.10, zc + 0.001), 0.001, 'hazard-plate')
    k.label('DANGER', 0.016, (cx - 0.20, cy - 0.094, zc + 0.0024), (1, 0, 0), (0, 1, 0), 'decal')
    k.label('ISOLATE BEFORE OPENING', 0.007, (cx - 0.20, cy - 0.120, zc + 0.0024), (1, 0, 0), (0, 1, 0), 'decal')
    for dy in (-0.33, 0.33):
        hinge(k, (cx - w / 2 + 0.030, cy + dy, zc + 0.002), UP, 0.09)
        latch(k, (cx + w / 2 - 0.075, cy + dy, zc - 0.001), PZ, UP)
    for i, dx in enumerate((-0.24, -0.16, 0.20)):
        k.rev('metal', [(0.022, 0.0), (0.028, 0.004), (0.028, 0.030), (0.020, 0.036)], (cx + dx, cy + h / 2, z + 0.045), UP, 14, 'conduit-gland')
        k.tube('metalDark', [(cx + dx, cy + h / 2 + 0.03, z + 0.045), (cx + dx, BAND[0] - 0.02, z + 0.045), (cx + dx, BAND[0] + 0.03, z + 0.012)], 0.016, 12, 'conduit')
        bar(k, 'metal', (0.060, 0.018, 0.050), (cx + dx, 2.14, z + 0.025), 0.004, 'conduit-clamp')
    # Emergency lighting unit over the unit.
    bar(k, 'metalDark', (0.30, 0.060, 0.045), (cx + 0.55, 2.15, z + 0.022), 0.008, 'emergency-light')
    bar(k, 'lampGuide', (0.24, 0.022, 0.004), (cx + 0.55, 2.15, z + 0.046), 0.002, 'emergency-lens')
    # Port: extinguisher in its bracket and a medical kit.
    ex, ey = -1.62, 0.98
    bar(k, 'habFrame', (0.26, 0.74, 0.012), (ex, 1.26, z + 0.006), 0.005, 'extinguisher-board')
    k.rev('crateOrange', [(0.0, 0.0), (0.070, 0.0), (0.078, 0.014), (0.078, 0.40), (0.062, 0.45), (0.030, 0.475), (0.030, 0.50)], (ex, ey, z + 0.095), UP, 28, 'extinguisher')
    k.rev('metalDark', [(0.030, 0.50), (0.034, 0.505), (0.034, 0.54), (0.0, 0.54)], (ex, ey, z + 0.095), UP, 20, 'extinguisher-valve')
    bar(k, 'metalDark', (0.12, 0.018, 0.022), (ex + 0.04, ey + 0.565, z + 0.095), 0.004, 'extinguisher-lever')
    bar(k, 'metal', (0.11, 0.012, 0.018), (ex + 0.045, ey + 0.535, z + 0.095), 0.003, 'extinguisher-lever')
    k.tube('rubber', [(ex - 0.03, ey + 0.52, z + 0.095), (ex - 0.10, ey + 0.50, z + 0.10), (ex - 0.105, ey + 0.30, z + 0.105)], 0.010, 10, 'extinguisher-hose')
    k.rev('metal', [(0.0, 0.0), (0.020, 0.0), (0.020, 0.010), (0.0, 0.010)], (ex + 0.02, ey + 0.52, z + 0.130), PZ, 14, 'extinguisher-gauge')
    for y in (ey + 0.10, ey + 0.33):
        ring = [(ex + math.cos(a) * 0.081, y, z + 0.095 + math.sin(a) * 0.081) for a in [math.radians(t) for t in range(-150, 151, 20)]]
        k.tube('metal', [(ex - 0.07, y, z + 0.012)] + ring[::-1] + [(ex + 0.07, y, z + 0.012)], 0.004, 6, 'extinguisher-strap')
    bar(k, 'crateOrange', (0.20, 0.050, 0.002), (ex, 1.69, z + 0.001), 0.001, 'fire-plate')
    k.label('FIRE  /  HALON', 0.016, (ex, 1.684, z + 0.0024), (1, 0, 0), (0, 1, 0), 'decalLight')
    mx, my = -2.52, 1.38
    bar(k, 'habLinen', (0.44, 0.34, 0.11), (mx, my, z + 0.055), 0.014, 'med-kit', seg=3)
    bar(k, 'metalDark', (0.46, 0.012, 0.115), (mx, my, z + 0.056), 0.003, 'med-kit-seam')
    for sx in (-0.13, 0.13):
        bar(k, 'metal', (0.040, 0.050, 0.008), (mx + sx, my, z + 0.113), 0.003, 'med-kit-catch')
    bar(k, 'btnGreen', (0.070, 0.022, 0.002), (mx, my + 0.095, z + 0.111), 0.0, 'med-cross')
    bar(k, 'btnGreen', (0.022, 0.070, 0.002), (mx, my + 0.095, z + 0.111), 0.0, 'med-cross')
    k.label('MEDICAL', 0.020, (mx, my - 0.115, z + 0.1105), (1, 0, 0), (0, 1, 0), 'decal')
    bar(k, 'metalDark', (0.50, 0.020, 0.090), (mx, my - 0.18, z + 0.045), 0.004, 'med-kit-shelf')


def aft_bulkhead(k):
    """Aft bulkhead either side of the pressure door: potable water service to
    starboard, the suit locker and door controls to port."""
    z = AFT - 0.012
    # Water service: a recessed tray carrying the treatment canister, its valve and gauge.
    cx, cy = 2.22, 1.34
    bar(k, 'equipment-enamel', (1.10, 0.92, 0.020), (cx, cy, z - 0.010), 0.008, 'water-tray', lit=0.2)
    for dx in (-0.51, 0.51):
        for dy in (-0.42, 0.42):
            fastener(k, (cx + dx, cy + dy, z - 0.020), NZ, 0.009)
    k.label('POTABLE  WATER', 0.030, (cx + 0.20, cy + 0.36, z - 0.0205), (-1, 0, 0), (0, 1, 0), 'decalLight')
    grille(k, (cx + 0.22, cy - 0.02, z - 0.021), NZ, UP, 0.40, 0.22, 8, 'metalDark', 0.012)
    tx, tz = 1.80, z - 0.115
    for y in (1.10, 1.50):
        bar(k, 'metalDark', (0.14, 0.060, 0.11), (tx, y, z - 0.065), 0.008, 'canister-saddle')
        ring = [(tx + math.cos(a) * 0.097, y, tz - math.sin(a) * 0.097) for a in [math.radians(t) for t in range(-160, 161, 20)]]
        k.tube('metal', ring, 0.004, 6, 'canister-strap')
    k.rev('metal', [(0.0, 0.0), (0.056, 0.0), (0.090, 0.022), (0.092, 0.060), (0.092, 0.46), (0.074, 0.50), (0.0, 0.50)], (tx, 1.03, tz), UP, 36, 'water-canister')
    k.rev('metalDark', [(0.074, 0.50), (0.078, 0.505), (0.078, 0.56), (0.0, 0.56)], (tx, 1.03, tz), UP, 28, 'canister-head')
    bar(k, 'accent', (0.12, 0.10, 0.003), (tx, 1.30, tz - 0.0925), 0.001, 'canister-label')
    for s in (-1, 1):
        xx = tx + s * 0.045
        k.tube('metal', [(xx, 1.59, tz), (xx, 1.66, tz), (xx, 1.70, tz + 0.03), (xx, 1.70, z - 0.012)], 0.012, 12, 'water-line')
        k.rev('metalDark', [(0.020, 0.0), (0.020, 0.014), (0.014, 0.020)], (xx, 1.70, z - 0.020), NZ, 14, 'line-flange')
    k.tube('metal', [(tx, 1.03, tz), (tx, 0.95, tz), (tx, 0.92, tz + 0.04), (tx, 0.20, tz + 0.04), (tx, 0.16, z - 0.012)], 0.013, 12, 'drain-line')
    k.rev('metalDark', [(0.0, 0.0), (0.045, 0.0), (0.045, 0.024), (0.0, 0.024)], (2.14, 1.02, z - 0.020), NZ, 26, 'pressure-gauge')
    k.rev('habLinen', [(0.038, 0.025), (0.0, 0.025)], (2.14, 1.02, z - 0.020), NZ, 24, 'gauge-dial')
    plate(k, 'decal', [(2.139, 1.02, z - 0.0462), (2.141, 1.02, z - 0.0462), (2.165, 1.045, z - 0.0462), (2.163, 1.047, z - 0.0462)][::-1], 'gauge-needle')
    bar(k, 'paintYellow', (0.090, 0.020, 0.020), (2.40, 1.02, z - 0.040), 0.004, 'isolation-valve')
    k.rev('metal', [(0.0, 0.0), (0.018, 0.0), (0.018, 0.026), (0.0, 0.026)], (2.40, 1.02, z - 0.020), NZ, 14, 'valve-stem')
    # Dispensing tap and cup shelf.
    bar(k, 'metalDark', (0.22, 0.012, 0.10), (2.66, 1.06, z - 0.07), 0.004, 'cup-shelf')
    k.tube('metal', [(2.66, 1.30, z - 0.020), (2.66, 1.30, z - 0.075), (2.66, 1.25, z - 0.085)], 0.011, 10, 'water-tap')
    k.rev('metalDark', [(0.0, 0.0), (0.016, 0.0), (0.016, 0.030), (0.0, 0.030)], (2.66, 1.335, z - 0.050), UP, 12, 'tap-button')
    # Port: suit locker (two doors, louvred top and bottom) on a plinth.
    lx, lz0, ld = -2.13, AFT - 0.445, 0.445
    bar(k, 'habCabinet', (1.38, 2.10, ld), (lx, 1.14, AFT - ld / 2), 0.008, 'suit-locker', lit=0.2)
    bar(k, 'metalDark', (1.34, 0.09, ld - 0.03), (lx, 0.045, AFT - ld / 2 + 0.015), 0.004, 'locker-plinth')
    toe_light(k, (lx, 0.082, lz0 + 0.016), 1.24, (0, -1, -0.6), along=(1, 0, 0))
    for s in (-1, 1):
        c = Vector((lx + s * 0.34, 1.16, lz0))
        bar(k, 'equipment-enamel', (0.655, 1.96, 0.020), c + Vector((0, 0, -0.010)), 0.006, 'locker-door', lit=0.2)
        bar(k, 'panelDark', (0.50, 1.24, 0.004), c + Vector((0, 0.02, -0.021)), 0.006, 'locker-door-field')
        for yy in (0.36, 1.94):
            grille(k, (c.x, yy, lz0 - 0.021), NZ, UP, 0.40, 0.11, 5, 'metalDark', 0.010)
        bar_pull(k, (lx + s * 0.055, 1.16, lz0 - 0.0205), NZ, UP, 0.22, 0.03)
        for yy in (0.40, 1.16, 1.92):
            hinge(k, (lx + s * 0.675, yy, lz0 - 0.018), UP, 0.08)
        label_card(k, (c.x, 1.72, lz0 - 0.0232), NZ, UP, 'EVA  %d' % (1 if s < 0 else 2), 0.09, 0.03)
    k.label('EVA  /  SUIT  LOCKER', 0.030, (lx, 2.215, lz0 - 0.0005), (-1, 0, 0), (0, 1, 0), 'decalLight')
    # Door controls and the manual pressure wheel on the jambs.
    bar(k, 'metalDark', (0.20, 0.32, 0.030), (-1.19, 1.36, z - 0.015), 0.008, 'door-control')
    bar(k, 'panelDark', (0.15, 0.085, 0.004), (-1.19, 1.44, z - 0.031), 0.003, 'door-control-display')
    for i, key in enumerate(('btnGreen', 'btnAmber')):
        bar(k, key, (0.040, 0.020, 0.006), (-1.225 + i * 0.07, 1.44, z - 0.034), 0.002, 'door-key')
    for i in range(2):
        bar(k, 'metal', (0.060, 0.050, 0.010), (-1.225 + i * 0.07, 1.335, z - 0.034), 0.004, 'door-button')
    k.label('LOCK', 0.016, (-1.19, 1.25, z - 0.0305), (-1, 0, 0), (0, 1, 0), 'decalLight')
    k.rev('metalDark', [(0.0, 0.0), (0.060, 0.0), (0.060, 0.024), (0.034, 0.034), (0.0, 0.034)], (1.22, 1.26, z), NZ, 24, 'wheel-hub')
    ring = [(1.22 + math.cos(math.radians(a)) * 0.105, 1.26 + math.sin(math.radians(a)) * 0.105, z - 0.065) for a in range(0, 361, 15)]
    k.tube('metal', ring, 0.010, 10, 'pressure-wheel')
    for a in (30, 150, 270):
        c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
        k.tube('metal', [(1.22 + c * 0.02, 1.26 + s * 0.02, z - 0.040), (1.22 + c * 0.10, 1.26 + s * 0.10, z - 0.065)], 0.007, 8, 'wheel-spoke')
    placard(k, 'MANUAL  EQUALISE', (1.22, 1.44, z - 0.0005), NZ, UP, 0.011)


def stair_cheeks(k):
    """The two walls flanking the stair to the flight deck: panelled below the
    handrail line, a padded panel at shoulder height, and a lit deck sign."""
    for s in (-1, 1):
        N = Vector((-s, 0, 0))
        x = s * 1.087
        cushion(k, 'habFabric', (x, 2.02, -3.92), N, UP, 1.36, 0.86, loft=0.028, channels=3, piping='habFabric', name='stair-pad')
        bar(k, 'habCabinet', (0.014, 0.90, 1.40), (s * 1.0945, 2.02, -3.92), 0.004, 'stair-pad-tray')
        # Deck sign: an edge-lit legend plate at the foot of the stair.
        bar(k, 'metalDark', (0.020, 0.115, 0.46), (s * 1.094, 2.66, -3.42), 0.006, 'deck-sign')
        bar(k, 'rubber', (0.004, 0.085, 0.42), (s * 1.083, 2.66, -3.42), 0.003, 'deck-sign-face')
        k.label('FLIGHT  DECK', 0.034, (s * 1.0805, 2.648, -3.42), (0, 0, s), (0, 1, 0), 'lampGuide')
        bar(k, 'lampGuide', (0.003, 0.004, 0.36), (s * 1.081, 2.612, -3.42), 0.0, 'deck-sign-rule')
        # Low step lights let into the cheek along the flight.
        for i in range(3):
            zz = -3.55 - i * 0.50
            yy = 0.42 + i * 0.32
            bar(k, 'metalDark', (0.008, 0.050, 0.16), (s * 1.096, yy, zz), 0.004, 'step-light')
            bar(k, 'lampWarm', (0.004, 0.018, 0.12), (s * 1.091, yy - 0.004, zz), 0.001, 'step-light-lens')


def build(k):
    desk(k)
    berth(k)
    galley(k)
    lounge_wall(k)
    forward_bulkhead(k)
    aft_bulkhead(k)
    stair_cheeks(k)
