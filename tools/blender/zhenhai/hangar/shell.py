"""Hall envelope: deck, side walls, portal frames and roof steel."""
import math

import numpy as np

from kit import (BARE, BLACK, DECK, GALV, GRAPHITE, MID_GREY, ORANGE, OXIDE, PALE_GREY, SHIP_GREY, WHITE,
                 COOL, CYAN, AMBER, tint)
from plan import *


def facing(k, origin, normal):
    """Frame whose local +Z looks along `normal`, local +Y is up."""
    n = np.asarray(normal, float)
    return k.frame(origin, np.cross((0, 1, 0), n), (0, 1, 0))


def panels(k, x0, x1, y0, y1, nx, ny, fin, col, proud=0.035, gap=0.012, bevel=0.03, jitter=0.05, skip=None,
           back=BLACK):
    """Pillow cladding in the local XY plane, facing +Z, over a dark backing."""
    dx, dy = (x1 - x0) / nx, (y1 - y0) / ny
    # The backing only shows in the joints. It sits well behind the pillows,
    # or the two fight for depth from across the hall.
    deep = -0.12
    if back is not None and not skip:
        k.quad((x0, y0, deep), (x1, y0, deep), (x1, y1, deep), (x0, y1, deep), 'void', back)
    for i in range(nx):
        for j in range(ny):
            a0, a1 = x0 + dx * i + gap, x0 + dx * (i + 1) - gap
            b0, b1 = y0 + dy * j + gap, y0 + dy * (j + 1) - gap
            if skip and skip(a0, a1, b0, b1):
                continue
            if back is not None and skip:
                # an opening left in the cladding must stay open behind it too
                k.quad((a0 - gap, b0 - gap, deep), (a1 + gap, b0 - gap, deep), (a1 + gap, b1 + gap, deep),
                       (a0 - gap, b1 + gap, deep), 'void', back)
            c = col(i, j) if callable(col) else col
            c = tint(c, 1 + (k.rng.random() - 0.5) * 2 * jitter)
            pts = [(a0, b0, 0), (a1, b0, 0), (a1, b1, 0), (a0, b1, 0),
                   (a0 + bevel, b0 + bevel, proud), (a1 - bevel, b0 + bevel, proud),
                   (a1 - bevel, b1 - bevel, proud), (a0 + bevel, b1 - bevel, proud)]
            k.mesh(pts, [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], fin, c)


def ribs(k, x0, x1, y0, y1, pitch, fin, col, w=0.11, proud=0.055, vertical=True):
    """Trapezoid stiffening ribs standing on the local XY plane."""
    if vertical:
        n = max(1, int(round((x1 - x0) / pitch)))
        for i in range(n):
            x = x0 + (x1 - x0) * (i + 0.5) / n
            pts = [(x - w, y0, 0), (x + w, y0, 0), (x + w * 0.45, y0, proud), (x - w * 0.45, y0, proud),
                   (x - w, y1, 0), (x + w, y1, 0), (x + w * 0.45, y1, proud), (x - w * 0.45, y1, proud)]
            k.mesh(pts, [(3, 2, 6, 7), (0, 3, 7, 4), (2, 1, 5, 6), (0, 1, 2, 3), (7, 6, 5, 4)], fin, col)
    else:
        n = max(1, int(round((y1 - y0) / pitch)))
        for i in range(n):
            y = y0 + (y1 - y0) * (i + 0.5) / n
            pts = [(x0, y - w, 0), (x0, y + w, 0), (x0, y + w * 0.45, proud), (x0, y - w * 0.45, proud),
                   (x1, y - w, 0), (x1, y + w, 0), (x1, y + w * 0.45, proud), (x1, y - w * 0.45, proud)]
            k.mesh(pts, [(2, 3, 7, 6), (3, 0, 4, 7), (1, 2, 6, 5), (3, 2, 1, 0), (4, 5, 6, 7)], fin, col)


def deck(k):
    """Hall floor and both side bay floors, in 5 m pours."""
    def field(x0, x1, z0, z1, col, jitter=0.09):
        nx = max(1, int(round((x1 - x0) / 5.0)))
        nz = max(1, int(round((z1 - z0) / 5.0)))
        for i in range(nx):
            for j in range(nz):
                a0, a1 = x0 + (x1 - x0) * i / nx, x0 + (x1 - x0) * (i + 1) / nx
                b0, b1 = z0 + (z1 - z0) * j / nz, z0 + (z1 - z0) * (j + 1) / nz
                c = tint(col, 1 + (k.rng.random() - 0.5) * 2 * jitter)
                k.quad((a0, FLOOR, b1), (a1, FLOOR, b1), (a1, FLOOR, b0), (a0, FLOOR, b0), 'floor', c)
    field(-WALL, WALL, BACK, FRONT, DECK)
    for s in (-1, 1):
        x0, x1 = (WALL, BAY_X) if s > 0 else (-BAY_X, -WALL)
        field(x0, x1, BAY_Z[0], BAY_Z[1], tint(DECK, 0.92))
    # Construction joints on the frame lines and the long axis.
    for z in FRAMES:
        k.box((-WALL, FLOOR, z - 0.011), (WALL, FLOOR + 0.003, z + 0.011), 'paint', tint(BLACK, 1.6), only=['+y'])
    for x in (-31.0, 0.0, 31.0):
        k.box((x - 0.011, FLOOR, BACK), (x + 0.011, FLOOR + 0.003, FRONT - 6), 'paint', tint(BLACK, 1.6), only=['+y'])


def column(k, z, top=CHORD_LO):
    """Portal column on the +X wall with its crane corbel."""
    x = WALL - 0.55
    k.ibeam((x, FLOOR, z), (x, top, z), 1.1, 0.72, 'steel', SHIP_GREY, tf=0.06, tw=0.04, up=(1, 0, 0),
            caps=(False, False))
    # base plate and anchor bolts
    k.cbox((x - 0.8, FLOOR, z - 0.6), (x + 0.55, FLOOR + 0.06, z + 0.6), 'steel', MID_GREY, 0.012)
    k.bolts((x - 0.1, FLOOR + 0.06, z), (0, 1, 0), [(a, b) for a in (-0.5, 0.5) for b in (-0.6, 0.0, 0.52)],
            0.035, 'metal', BARE, up=(0, 0, 1))
    # impact guard in warning paint
    k.box((x - 0.62, FLOOR + 0.06, z - 0.41), (x + 0.55, FLOOR + 1.3, z + 0.41), 'hazard', ORANGE, skip=('-y', '+x'))
    k.box((x - 0.66, FLOOR + 1.3, z - 0.45), (x + 0.55, FLOOR + 1.38, z + 0.45), 'steel', GRAPHITE, skip=('+x',))
    # web stiffeners
    for y in (-10.9, -4.0, 4.0, 11.0, 17.0, 17.9):
        for sz in (-1, 1):
            k.box((x - 0.49, y, z + sz * 0.02), (x + 0.49, y + 0.03, z + sz * 0.36), 'steel', SHIP_GREY)
    # corbel under the runway girder
    with k.at(x - 0.55, RAIL - 1.6, z):
        k.prism([(0.0, 0.0), (-2.4, 0.0), (-2.4, -0.35), (0.0, -1.9)], -0.3, 0.3, 'steel', SHIP_GREY)
        k.box((-2.5, 0.0, -0.36), (0.0, 0.05, 0.36), 'steel', MID_GREY)


def runway(k):
    """Crane girders and rails along both walls, with the walkway cable tray."""
    for s in (-1, 1):
        x = s * RUNWAY
        k.ibeam((x, RAIL - 0.85, BACK + 0.3), (x, RAIL - 0.85, FRONT - 0.2), 1.5, 0.62, 'steel', GRAPHITE,
                tf=0.07, tw=0.035, up=(0, 1, 0))
        k.box((x - 0.06, RAIL - 0.1, BACK + 0.4), (x + 0.06, RAIL, FRONT - 0.4), 'metal', BARE)
        for z in np.arange(BACK + 1.5, FRONT - 1, 1.5):
            k.box((x - 0.14, RAIL - 0.1, z - 0.05), (x + 0.14, RAIL - 0.075, z + 0.05), 'metal', GALV)
        # end stops
        for z in (BACK + 0.6, FRONT - 0.6):
            k.cbox((x - 0.2, RAIL, z - 0.25), (x + 0.2, RAIL + 0.55, z + 0.25), 'hazard', ORANGE, 0.03)
        # girder web stiffeners
        for z in np.arange(BACK + 2.5, FRONT, 5.0):
            for sx in (-1, 1):
                k.box((x + sx * 0.02, RAIL - 1.52, z - 0.015), (x + sx * 0.29, RAIL - 0.18, z + 0.015), 'steel', SHIP_GREY)


def wall_east(k):
    """+X side wall. The west wall is the same build mirrored."""
    spans = [BACK] + sorted(FRAMES) + [FRONT]
    with facing(k, (WALL, 0, 0), (-1, 0, 0)):          # local x = game z
        for a, b in zip(spans[:-1], spans[1:]):
            n = max(1, int(round((b - a) / 3.0)))
            bay = BAY_Z[0] - 0.01 < a and b < BAY_Z[1] + 0.01
            lo = BAY_TOP if bay else FLOOR
            if not bay:
                # insulated lower course, ribbed
                panels(k, a, b, FLOOR + 0.35, -8.0, n, 2, 'panel', GRAPHITE, proud=0.05, jitter=0.07)
                ribs(k, a, b, FLOOR + 0.45, -8.1, 0.75, 'panel', tint(GRAPHITE, 0.9), proud=0.11)
                k.box((a, FLOOR, 0), (b, FLOOR + 0.35, 0.16), 'steel', tint(GRAPHITE, 0.8), skip=('-z', '-y'))
            # waist band
            if not bay:
                k.box((a, -8.0, 0), (b, -7.3, 0.09), 'steel', ORANGE, skip=('-z',))
            y0 = max(lo, -7.3)
            rows = [(y0, 0.2), (0.2, 6.2), (6.2, 12.2), (12.2, 17.0)]
            for r, (p, q) in enumerate(rows):
                tone = MID_GREY if r < 2 else GRAPHITE
                panels(k, a, b, p, q, n, 1, 'panel', tone, proud=0.04, jitter=0.045)
            # horizontal girts
            for y in (0.2, 6.2, 12.2):
                k.box((a, y - 0.09, 0), (b, y + 0.09, 0.14), 'steel', MID_GREY, skip=('-z',))
            # dark upper course behind the runway and clerestory louvres
            panels(k, a, b, 17.0, 24.0, n, 1, 'panel', GRAPHITE, proud=0.04, jitter=0.06)
            panels(k, a, b, 24.0, ROOF, n, 1, 'panel', tint(GRAPHITE, 0.85), proud=0.04, jitter=0.06)
            if (b - a) > 10:
                mid = (a + b) / 2
                louvre(k, mid - 4.5, mid + 4.5, 24.9, 28.3)
    z0, z1 = BAY_Z
    k.box((WALL - 0.12, BAY_TOP - 1.1, z0), (WALL + 0.9, BAY_TOP + 0.25, z1), 'steel', ORANGE, skip=('+x',))
    k.box((WALL - 0.124, BAY_TOP - 1.08, z0), (WALL - 0.12, BAY_TOP - 0.62, z1), 'hazard', ORANGE, only=['-x'])


def louvre(k, x0, x1, y0, y1, pitch=0.28):
    """Fixed blade ventilation bank in the local XY plane, facing +Z."""
    k.box((x0 - 0.12, y0 - 0.12, 0), (x1 + 0.12, y1 + 0.12, 0.07), 'steel', MID_GREY, skip=('-z',))
    k.quad((x0, y0, 0.072), (x1, y0, 0.072), (x1, y1, 0.072), (x0, y1, 0.072), 'void', BLACK)
    n = int((y1 - y0) / pitch)
    for i in range(n):
        y = y0 + (y1 - y0) * (i + 0.5) / n
        k.quad((x0, y - 0.11, 0.075), (x1, y - 0.11, 0.075), (x1, y + 0.1, 0.17), (x0, y + 0.1, 0.17), 'grate', MID_GREY)
        k.quad((x0, y + 0.1, 0.17), (x1, y + 0.1, 0.17), (x1, y + 0.115, 0.075), (x0, y + 0.115, 0.075), 'grate', GRAPHITE)
    for x in (x0 + (x1 - x0) / 3, x0 + 2 * (x1 - x0) / 3):
        k.box((x - 0.04, y0, 0.07), (x + 0.04, y1, 0.19), 'steel', MID_GREY, skip=('-z',))


def side_bay_shell(k):
    """Recess behind the +X wall: back wall, end walls and beamed soffit."""
    z0, z1 = BAY_Z
    with facing(k, (BAY_X, 0, 0), (-1, 0, 0)):
        n = int((z1 - z0) / 3.0)
        panels(k, z0, z1, FLOOR + 0.3, -9.5, n, 1, 'panel', GRAPHITE, proud=0.05, jitter=0.08)
        panels(k, z0, z1, -9.5, BAY_TOP, n, 1, 'panel', MID_GREY, proud=0.04, jitter=0.06)
        k.box((z0, -9.62, 0), (z1, -9.38, 0.1), 'steel', OXIDE, skip=('-z',))
        k.box((z0, FLOOR, 0), (z1, FLOOR + 0.3, 0.14), 'steel', tint(GRAPHITE, 0.8), skip=('-z', '-y'))
    for z, n in ((z0, (0, 0, 1)), (z1, (0, 0, -1))):
        with facing(k, (WALL if n[2] > 0 else BAY_X, 0, z), n):
            w = BAY_X - WALL
            panels(k, 0, w, FLOOR + 0.3, -9.5, 8, 1, 'panel', GRAPHITE, proud=0.05, jitter=0.08)
            panels(k, 0, w, -9.5, BAY_TOP, 8, 1, 'panel', MID_GREY, proud=0.04, jitter=0.06)
            k.box((0, -9.62, 0), (w, -9.38, 0.1), 'steel', OXIDE, skip=('-z',))
            k.box((0, FLOOR, 0), (w, FLOOR + 0.3, 0.14), 'steel', tint(GRAPHITE, 0.8), skip=('-z', '-y'))
    # soffit slab and its down-stand beams
    k.quad((WALL, BAY_TOP, z0), (BAY_X, BAY_TOP, z0), (BAY_X, BAY_TOP, z1), (WALL, BAY_TOP, z1), 'panel', tint(GRAPHITE, 1.2))
    for z in np.arange(z0, z1 + 0.1, 7.5):
        k.ibeam((WALL + 0.2, BAY_TOP - 0.45, z), (BAY_X, BAY_TOP - 0.45, z), 0.9, 0.4, 'steel', SHIP_GREY)
    for x in (WALL + 8.5, WALL + 17.5):
        k.ibeam((x, BAY_TOP - 0.3, z0), (x, BAY_TOP - 0.3, z1), 0.6, 0.3, 'steel', SHIP_GREY, up=(0, 1, 0))


def haunch(k, z, heavy):
    """One side of a pressure frame. The gap between knees carries the crane."""
    w = 1.8 if heavy else 0.75
    with k.at(z=z):
        brace = [(56, 16.9), (57.4, 10.1), (60.7, -3.2), (61.8, -3.2),
                 (61.8, 17.25), (51, 17.25), (51, 16.9)]
        k.prism(brace, -w, w, 'steel', GRAPHITE)
        # A long sloping shield with a recessed luminous joint across its foot.
        with k.at(60.7, -3.2, rz=math.atan(0.245)):
            for a, b, tone in [(0, 3.2, SHIP_GREY), (3.3, 5.2, ORANGE), (5.3, 13.8, PALE_GREY)]:
                k.cbox((-0.44, a, -w - .05), (.25, b, w + .05), 'panel', tone, .16)
            for u in (-1, 1):
                with k.at(z=u * (w - .21)):
                    k.box((-.51, 5.8, -.1), (-.43, 13.3, .1), 'steel', BLACK)
                    k.box((-.54, 6.1, -.055), (-.51, 13, .055), 'lamp', tint(CYAN, .20), only=['-x'])
        if heavy:
            k.prism([(47, 16.8), (54.4, 10.2), (57.6, 10.2), (58.2, 17.3), (47, 17.3)],
                    -w - .14, w + .14, 'panel', SHIP_GREY)
            k.rhs((47, 16.6, 0), (54.4, 10, 0), 2.85, .22, 'steel', BLACK)
            for t in (0, 1, 2):
                k.rhs((47.3 + t * 1.85, 16.15 - t * 1.65, 0), (48.83 + t * 1.85, 14.79 - t * 1.65, 0),
                      1.82, .09, 'lamp', tint(COOL, .5))
            k.light('area', (50, 13.1, 0), (-.68, -.76, 0), COOL, 8500, size=6, size_y=1.8)
        # Box arch with laminated flanges. Bottom stays above the trolley.
        web = [(0, 26.4), (29, 26.4), (36, 23.45), (61.8, 23.45), (61.8, 29.8), (0, 29.8)]
        k.prism(web, -w, w, 'steel', GRAPHITE)
        for side in (-1, 1):
            with k.at(z=side * w, mirror='z' if side < 0 else None):
                k.prism([(0, 26.2), (29, 26.2), (36, 23.25), (61, 23.25), (61, 24.2),
                         (36.2, 24.2), (29.2, 27.1), (0, 27.1)], 0, .28, 'steel', MID_GREY)
                for x in (4, 12, 21, 39, 48, 57):
                    k.box((x, 27 if x < 30 else 24, 0), (x + .42, 29.6, .18), 'metal', BARE)


def gallery(k, z, occupied):
    """Upper lintels split around recessed, lit gallery windows."""
    with facing(k, (WALL, 0, z), (-1, 0, 0)):
        k.prism([(-6.9, 7), (-5.9, 6), (5.9, 6), (6.9, 7), (6.9, 12), (-6.9, 12)],
                .18, 1.15, 'panel', GRAPHITE)
        k.cbox((-6.15, 5.66, .18), (6.15, 6.35, 1.58), 'steel', PALE_GREY, .16)
        if not occupied:
            with k.at(z=1.18):
                louvre(k, -5.6, 5.6, 7.1, 10.3, .38)
            return
        k.box((-5.7, 6.6, 1.16), (5.7, 10.4, 1.19), 'rubber', BLACK)
        for i in range(6):
            x = -5.55 + 1.85 * i
            k.box((x, 7.3, 1.19), (x + 1.75, 9.7, 1.22), 'steel', SHIP_GREY)
            k.box((x, 7.28, 1.23), (x + 1.76, 9.74, 1.65), 'glass', GRAPHITE, only=['+z'])
            k.box((x, 7.12, 1.2), (x + .09, 9.82, 1.7), 'metal', GALV)
            k.box((x + .14, 9.56, 1.24), (x + 1.68, 9.67, 1.44), 'screen', COOL)
            if (i + int(z)) % 3:
                k.box((x + .22, 7.3, 1.23), (x + 1.2, 7.85, 1.51), 'steel', GRAPHITE)
                k.box((x + .27, 7.96, 1.3), (x + .98, 8.44, 1.33), 'screen', tint(CYAN, .28))
        k.light('area', (0, 9.51, 1.48), (0, -1, -.32), CYAN, 460, size=10, size_y=.4)


def roof(k):
    spans = [BACK] + sorted(FRAMES) + [FRONT]
    # deck sheets between purlins
    for a, b in zip(spans[:-1], spans[1:]):
        for i in range(16):
            c = tint(GRAPHITE, 0.85 + 0.2 * k.rng.random())
            x0, x1 = NODES[i], NODES[i + 1]
            k.quad((x0, ROOF, a), (x1, ROOF, a), (x1, ROOF, b), (x0, ROOF, b), 'panel', c)
    for x in NODES[1:-1]:
        for a, b in zip(spans[:-1], spans[1:]):
            k.ibeam((x, ROOF - 0.21, a), (x, ROOF - 0.21, b), 0.42, 0.22, 'steel', SHIP_GREY, up=(0, 1, 0),
                    caps=(False, False))
    # secondary rafters carry the sheet at mid panel
    for i in range(16):
        x = (NODES[i] + NODES[i + 1]) / 2
        k.box((x - 0.05, ROOF - 0.16, BACK), (x + 0.05, ROOF, FRONT), 'steel', tint(GRAPHITE, 1.3), skip=('+y',))
    for mirror in (None, 'x'):
        with k.at(mirror=mirror):
            for i, z in enumerate(FRAMES):
                haunch(k, z, i % 3 == 0)
                if i:
                    gallery(k, z + 7.5, i % 3 != 1)
                    overhead(k, z + 7.5, i)


def overhead(k, z, i):
    """Paired longitudinal service keels flanking a deep central light well."""
    with k.at(z=z):
        k.cbox((1.45, 25.2, -7.46), (7.5, 26.6, 7.46), 'steel', GRAPHITE, .28)
        k.cbox((1.65, 24.78, -6.94), (4.7, 25.25, 6.94), 'panel', SHIP_GREY, .19)
        k.box((4.94, 25.16, -6.98), (5.13, 25.2, 6.98), 'screen', CYAN, only=['-y'])
        for u in (-1, 1):
            k.box((5.5, 25.14, 5.66*u), (6.85, 25.2, 6.45*u), 'panel', ORANGE)
        for j in range(9):
            k.box((.13, 28.7, j - 4.1), (1.36, 29.1, j - 3.96), 'metal', BARE)
        for x, y, colour in [(14, 25.1, COOL), (42, 23.65, (.56, .81, 1))]:
            # A broad reflector over the stand, narrower strips over the aisles.
            k.cbox((x - 3.8, y, -6.95), (x + 3.8, y + 1.65, 6.95), 'panel', SHIP_GREY, .48)
            k.cbox((x - 2.65, y - .31, -5.26), (x + 2.65, y + .11, 5.26), 'steel', BLACK, .13)
            pad = 5 <= i <= 8
            live = pad or i % 3 != 0
            for dx in (-1, 1):
                w = .72 if pad else .35
                k.box((x + dx - w, y - .36, -4.7), (x + dx + w, y - .31, 4.7),
                      'lamp' if live else 'panel', tint(colour, .38 if pad else .24) if live else MID_GREY)
            for a in (-2.4, 0, 2.4):
                k.box((x - 2.3, y - .43, a - .075), (x + 2.3, y - .36, a + .075), 'steel', GRAPHITE)
            if live:
                k.light('area', (x, y - .48, 0), (-.12, -1, 0), colour, 36000 if pad else 20000,
                        size=3, size_y=9, spread=math.radians(108))
            # Spill lights the underside of the arches.
            k.light('area', (x + 4, y + .4, 0), (1, .6, 0), (.35, .63, 1), 1100, size=1, size_y=8)
        k.cbox((24, 26.8, -5.23), (31, 29.95, 5.23), 'panel', GRAPHITE, .5)
        for j in range(7):
            k.box((24.8, 26.6, -4 + 1.25*j), (30.4, 26.83, -3.43 + 1.25*j), 'steel', MID_GREY)
        k.cbox((46, 23.4, -5.1), (57, 28, 5.1), 'panel', GRAPHITE, .72)
        for j in range(3):
            k.box((48, 23.37, 2 + .4*j), (51 - j*.5, 23.4, 2.18 + .4*j), 'screen', AMBER, only=['-y'])


def build(k):
    deck(k)
    for m in (None, 'x'):
        with k.at(mirror=m):
            wall_east(k)
            side_bay_shell(k)
            for z in FRAMES:
                column(k, z)
    runway(k)
    roof(k)
