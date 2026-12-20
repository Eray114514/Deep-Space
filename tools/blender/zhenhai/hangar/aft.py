"""Aft wall: cargo lock, dispatch room, stair tower, goods lift, extract fans."""
import math

import numpy as np

from kit import (AMBER, BARE, BEACON, BLACK, BLUE, COOL, GALV, GRAPHITE, GREEN, MID_GREY, ORANGE, OXIDE, PALE_GREY,
                 RED, RUBBER, SCREEN, SHIP_GREY, SODIUM, WHITE, YELLOW, tint, blend)
from plan import *
from shell import facing, panels, ribs, louvre
from parts import rail, stair, deck_plate, hatch, cabinet, bollard, placard, flood, beacon

CX, CF, CT, CZ = CONTROL['x'], CONTROL['floor'], CONTROL['top'], CONTROL['front']
DOOR_X, DOOR_TOP = CARGO['x'], CARGO['top']
FRAME_X, FRAME_TOP = 15.5, -3.4
ROOM_BACK = BACK - 7.0


def wall(k):
    def clear(x0, x1, y0, y1):
        cargo = x1 > -FRAME_X and x0 < FRAME_X and y0 < FRAME_TOP
        room = x1 > -FRAME_X and x0 < FRAME_X and y1 > CF - 0.6 and y0 < 6.2
        return cargo or room

    with facing(k, (0, 0, BACK), (0, 0, 1)):                 # local x = game x
        panels(k, -WALL, WALL, FLOOR + 0.35, -8.0, 40, 2, 'panel', GRAPHITE, proud=0.05, jitter=0.07, skip=clear)
        for x0, x1 in ((-WALL, -FRAME_X), (FRAME_X, WALL)):
            ribs(k, x0, x1, FLOOR + 0.45, -8.1, 0.775, 'panel', tint(GRAPHITE, 0.9), proud=0.11)
            k.box((x0, FLOOR, 0), (x1, FLOOR + 0.35, 0.16), 'steel', tint(GRAPHITE, 0.8), skip=('-z', '-y'))
            k.box((x0, -8.0, 0), (x1, -7.3, 0.09), 'steel', ORANGE, skip=('-z',))
        panels(k, -WALL, WALL, -7.3, 0.2, 40, 1, 'panel', PALE_GREY, proud=0.04, jitter=0.045, skip=clear)
        panels(k, -WALL, WALL, 0.2, 6.2, 40, 1, 'panel', PALE_GREY, proud=0.04, jitter=0.045, skip=clear)
        panels(k, -FRAME_X, FRAME_X, FRAME_TOP, CF - 0.3, 10, 1, 'panel', GRAPHITE, proud=0.04, jitter=0.06)
        panels(k, -FRAME_X, FRAME_X, CT + 0.4, 6.2, 10, 1, 'panel', PALE_GREY, proud=0.04, jitter=0.045)
        panels(k, -WALL, WALL, 6.2, 11.6, 40, 1, 'panel', SHIP_GREY, proud=0.04, jitter=0.05)
        panels(k, -WALL, WALL, 11.6, 17.0, 40, 1, 'panel', SHIP_GREY, proud=0.04, jitter=0.05)
        panels(k, -WALL, WALL, 17.0, 24.0, 40, 1, 'panel', GRAPHITE, proud=0.04, jitter=0.06)
        panels(k, -WALL, WALL, 24.0, ROOF, 40, 1, 'panel', tint(GRAPHITE, 0.85), proud=0.04, jitter=0.06)
        for y in (0.2, 6.2):
            for x0, x1 in ((-WALL, -CX - 0.2), (CX + 0.2, WALL)):
                k.box((x0, y - 0.09, 0), (x1, y + 0.09, 0.14), 'steel', MID_GREY, skip=('-z',))
        k.box((-WALL, 16.55, 0.04), (WALL, 17.0, 0.1), 'steel', OXIDE, skip=('-z',))
        # yard lettering
        with k.at(-38.5, 8.3, 0.046):
            k.text('D04', 8.6, 'paint', WHITE, 'latin')
        with k.at(38.5, 9.6, 0.046):
            k.text('镇海船坞', 4.6, 'paint', WHITE, 'cjk', spacing=1.08)
        with k.at(38.5, 7.7, 0.046):
            k.text('ZHENHAI DOCKYARD  ·  CURIE ORBITAL', 1.05, 'paint', tint(WHITE, 0.85), 'latin', spacing=1.1)
        for x in (-18.0, 7.0):
            louvre(k, x, x + 11.0, 25.0, 28.4)
        fan(k, -42.0, 22.6, 4.2)
        fan(k, 42.0, 22.6, 4.2)


def fan(k, x, y, r):
    """Extract fan in the local XY plane, facing +Z."""
    k.cyl((x, y, 0.045), (x, y, 0.05), r, 'void', BLACK, n=32, caps=(False, True))
    k.lathe((x, y, 0.04), (0, 0, 1), [(r + 0.5, 0.0), (r + 0.5, 0.45), (r + 0.3, 0.7), (r, 0.7), (r, 0.02)], 'steel', MID_GREY, n=32)
    k.lathe((x, y, 0.05), (0, 0, 1), [(0.85, 0.0), (0.85, 0.35), (0.6, 0.6), (0.0, 0.68)], 'steel', GRAPHITE, n=16)
    for i in range(7):
        t = i * 2 * math.pi / 7 + 0.2

        def at(rad, da, z):
            return (x + rad * math.cos(t + da), y + rad * math.sin(t + da), z)
        pts = [at(0.8, -0.42, 0.12), at(r - 0.12, -0.13, 0.2), at(r - 0.12, 0.16, 0.48), at(0.8, 0.36, 0.42)]
        k.quad(*pts, 'steel', tint(SHIP_GREY, 0.8))
    for rad in (r * 0.3, r * 0.53, r * 0.76, r * 0.98):
        ring = [(x + rad * math.cos(t), y + rad * math.sin(t), 0.74) for t in np.linspace(0, 2 * math.pi, 25)]
        k.tube(ring, 0.022, 'metal', GALV, n=5, caps=(False, False))
    for i in range(8):
        t = i * math.pi / 4
        k.tube([(x + 0.7 * math.cos(t), y + 0.7 * math.sin(t), 0.72), (x + (r + 0.3) * math.cos(t), y + (r + 0.3) * math.sin(t), 0.72)],
               0.03, 'metal', GALV, n=5, caps=(False, False))
    k.bolts((x, y, 0.04), (0, 0, 1), [((r + 0.8) * math.cos(t), (r + 0.8) * math.sin(t)) for t in np.arange(0, 6.28, 0.3927)],
            0.05, 'metal', BARE)


def cargo_door(k):
    """Closed sectional lock door to the yard's internal freight way."""
    with facing(k, (0, 0, BACK), (0, 0, 1)):
        d = -0.9
        # reveals
        k.face([(-DOOR_X, FLOOR, d), (-DOOR_X, FLOOR, 0), (-DOOR_X, DOOR_TOP, 0), (-DOOR_X, DOOR_TOP, d)], (1, 0, 0), 'steel', GRAPHITE)
        k.face([(DOOR_X, FLOOR, 0), (DOOR_X, FLOOR, d), (DOOR_X, DOOR_TOP, d), (DOOR_X, DOOR_TOP, 0)], (-1, 0, 0), 'steel', GRAPHITE)
        k.face([(-DOOR_X, DOOR_TOP, d), (-DOOR_X, DOOR_TOP, 0), (DOOR_X, DOOR_TOP, 0), (DOOR_X, DOOR_TOP, d)], (0, -1, 0), 'steel', GRAPHITE)
        k.face([(-DOOR_X, FLOOR, d), (DOOR_X, FLOOR, d), (DOOR_X, FLOOR, 0), (-DOOR_X, FLOOR, 0)], (0, 1, 0), 'tread', tint(GALV, 0.5))
        # frame standing proud of the wall
        for s in (-1, 1):
            k.box((s * DOOR_X, FLOOR, 0.0), (s * FRAME_X, FRAME_TOP, 0.35), 'steel', SHIP_GREY, skip=('-z', '-y'))
            k.box((s * DOOR_X, FLOOR + 0.02, 0.35), (s * FRAME_X, FLOOR + 4.0, 0.354), 'hazard', ORANGE, only=['+z'])
            k.box((s * (DOOR_X - 0.004), FLOOR + 0.02, d), (s * (DOOR_X - 0.004), FLOOR + 4.0, 0.35), 'hazard', ORANGE,
                  only=['-x' if s > 0 else '+x'])
            # guide track
            k.box((s * (DOOR_X - 0.35), FLOOR, d), (s * DOOR_X, DOOR_TOP, d + 0.3), 'steel', tint(GRAPHITE, 0.8), skip=('-z', '-y', '+y'))
        k.box((-DOOR_X, DOOR_TOP, 0.0), (DOOR_X, FRAME_TOP, 0.35), 'steel', SHIP_GREY, skip=('-z',))
        k.box((-DOOR_X, DOOR_TOP, 0.35), (DOOR_X, DOOR_TOP + 0.5, 0.354), 'hazard', ORANGE, only=['+z'])
        # leaf in nine sections
        n = 9
        h = (DOOR_TOP - FLOOR) / n
        zs = d + 0.04
        for i in range(n):
            y0, y1 = FLOOR + i * h + 0.02, FLOOR + (i + 1) * h - 0.02
            tone = tint(SHIP_GREY, 0.9 + 0.12 * k.rng.random())
            k.cbox((-DOOR_X + 0.36, y0, d), (DOOR_X - 0.36, y1, zs + 0.06), 'steel', tone, 0.03, skip=('-z',))
            for y in ((y0 + h * 0.28, y0 + h * 0.68) if i in (0, 1, 2, 7, 8) else ()):
                k.box((-DOOR_X + 0.5, y - 0.05, zs + 0.06), (DOOR_X - 0.5, y + 0.05, zs + 0.11), 'steel', tint(tone, 0.9), skip=('-z',))
            if i == 0:
                k.box((-DOOR_X + 0.4, y0 + 0.05, zs + 0.062), (DOOR_X - 0.4, y0 + 0.3, zs + 0.064), 'hazard', ORANGE, only=['+z'])
            if i == 1:
                for x in (-9.0, -3.0, 3.0, 9.0):
                    k.cbox((x - 0.55, y0 + 0.75, zs + 0.06), (x + 0.55, y1 - 0.12, zs + 0.1), 'steel', GRAPHITE, 0.02, skip=('-z',))
                    k.box((x - 0.45, y0 + 0.82, zs + 0.1), (x + 0.45, y1 - 0.19, zs + 0.102), 'void', (0.02, 0.03, 0.04), only=['+z'])
        with k.at(0, -11.6, zs + 0.066):
            k.text('C1', 3.6, 'paint', WHITE, 'latin')
        with k.at(0, -7.75, zs + 0.066):
            k.text('货运闸  ·  CARGO LOCK', 0.62, 'paint', WHITE, 'cjk', spacing=1.06)
        # wicket door for crew
        with k.at(-11.2, FLOOR, zs + 0.05):
            hatch(k, 1.0, 2.05, None, tint(SHIP_GREY, 0.85), lamp=False)
        # drive and lock state
        k.cbox((DOOR_X - 2.4, DOOR_TOP + 0.02, 0.35), (DOOR_X - 0.2, FRAME_TOP - 0.05, 1.0), 'steel', ORANGE, 0.04)
        k.cyl((DOOR_X - 3.6, (DOOR_TOP + FRAME_TOP) / 2, 0.68), (DOOR_X - 2.4, (DOOR_TOP + FRAME_TOP) / 2, 0.68), 0.3, 'steel', GRAPHITE, n=14)
        k.cbox((-1.6, DOOR_TOP + 0.3, 0.35), (1.6, FRAME_TOP - 0.3, 0.43), 'steel', tint(BLACK, 2.0), 0.02)
        for i in (-1, 0, 1):
            k.cyl((i * 0.9, (DOOR_TOP + FRAME_TOP) / 2, 0.43), (i * 0.9, (DOOR_TOP + FRAME_TOP) / 2, 0.46), 0.16, 'screen', (0.95, 0.06, 0.03), n=12, caps=(False, True))
    for x in np.arange(-15.0, 15.1, 5.0):
        bollard(k, (x, FLOOR, BACK + 2.4), h=1.1, r=0.1)
    # keep-clear hatching on the deck
    k.box((-DOOR_X, FLOOR, BACK + 0.36), (DOOR_X, FLOOR + 0.004, BACK + 1.6), 'hazard', ORANGE, only=['+y'])


def control_room(k):
    """Glazed dispatch room cantilevered over the cargo lock."""
    slope = 0.9 / (CT - 1.15 - CF)
    sill = CF + 0.95

    def front(y):
        return CZ + (y - sill) * slope

    # shell
    k.box((-CX, CF - 0.5, BACK), (CX, CF, CZ), 'steel', SHIP_GREY, skip=('-z', '+y'))
    k.box((-CX - 0.4, CT, BACK), (CX + 0.4, CT + 0.4, front(CT) + 0.5), 'steel', SHIP_GREY, skip=('-z', '-y'))
    k.box((-CX - 0.4, CT - 0.12, front(CT) + 0.38), (CX + 0.4, CT, front(CT) + 0.5), 'steel', SHIP_GREY, skip=('+y',))
    k.box((-CX, CF, CZ - 0.12), (CX, sill, CZ), 'steel', SHIP_GREY, skip=('-y',))
    k.box((-CX, CF + 0.38, CZ), (CX, CF + 0.62, CZ + 0.012), 'steel', OXIDE, only=['+z'])
    with facing(k, (0, 0, CZ + 0.014), (0, 0, 1)):
        with k.at(0, CF + 0.08, 0):
            k.text('调度中心  ·  DISPATCH  D04', 0.26, 'paint', tint(WHITE, 0.9), 'cjk', spacing=1.06)
    for s in (-1, 1):
        k.box((s * CX, CF, BACK), (s * (CX + 0.2), CT, CZ), 'steel', SHIP_GREY, skip=('-z',))
        # raked corner post
        k.rhs((s * (CX + 0.1), sill - 0.3, CZ - 0.06 + (-0.3) * slope), (s * (CX + 0.1), CT, front(CT) - 0.06), 0.2, 0.22, 'steel', GRAPHITE, up=(1, 0, 0))
        # triangular cheek closing the rake
        k.face([(s * (CX + 0.2), sill, CZ), (s * (CX + 0.2), CT, front(CT)), (s * (CX + 0.2), CT, CZ)], (s, 0, 0), 'steel', SHIP_GREY)
        k.face([(s * CX, sill, CZ), (s * CX, CT, CZ), (s * CX, CT, front(CT))], (-s, 0, 0), 'steel', tint(SHIP_GREY, 0.7))
    # glazing bars and panes
    xs = [-CX + 3.2 * i for i in range(11)]
    for x in xs:
        k.rhs((x, sill, CZ - 0.02), (x, CT, front(CT) - 0.02), 0.16, 0.09, 'steel', GRAPHITE, up=(1, 0, 0))
    for y in (sill, CT - 0.06):
        k.rhs((-CX, y + 0.03, front(y) - 0.02), (CX, y + 0.03, front(y) - 0.02), 0.14, 0.1, 'steel', GRAPHITE, up=(0, 1, 0))
    for a, b in zip(xs[:-1], xs[1:]):
        k.quad((a + 0.045, sill + 0.08, front(sill + 0.08)), (b - 0.045, sill + 0.08, front(sill + 0.08)),
               (b - 0.045, CT - 0.08, front(CT - 0.08)), (a + 0.045, CT - 0.08, front(CT - 0.08)), 'glass', (0.6, 0.75, 0.8))
    # interior: carpet, soffit, back and side walls
    dark = (0.11, 0.12, 0.13)
    k.quad((-CX, CF + 0.004, CZ - 0.12), (CX, CF + 0.004, CZ - 0.12), (CX, CF + 0.004, ROOM_BACK), (-CX, CF + 0.004, ROOM_BACK), 'panel', (0.03, 0.035, 0.045))
    k.quad((-CX, CT - 0.004, ROOM_BACK), (CX, CT - 0.004, ROOM_BACK), (CX, CT - 0.004, front(CT) + 0.4), (-CX, CT - 0.004, front(CT) + 0.4), 'panel', (0.09, 0.095, 0.1))
    k.quad((-CX, CF, ROOM_BACK), (CX, CF, ROOM_BACK), (CX, CT, ROOM_BACK), (-CX, CT, ROOM_BACK), 'panel', dark)
    k.quad((-CX, CF, CZ), (-CX, CF, ROOM_BACK), (-CX, CT, ROOM_BACK), (-CX, CT, CZ), 'panel', dark)
    k.quad((CX, CF, ROOM_BACK), (CX, CF, CZ), (CX, CT, CZ), (CX, CT, ROOM_BACK), 'panel', dark)
    # status wall: a mosaic of live tiles
    palette = [(0.08, 0.45, 0.75), (0.04, 0.22, 0.4), (0.75, 0.4, 0.06), (0.08, 0.55, 0.28), (0.015, 0.05, 0.08),
               (0.03, 0.12, 0.2), (0.5, 0.08, 0.05)]
    zt = ROOM_BACK + 0.06
    k.box((-12.6, CF + 1.3, ROOM_BACK), (12.6, CT - 0.25, zt - 0.01), 'steel', BLACK, skip=('-z',))
    for i in range(12):
        for j in range(3):
            x0 = -12.3 + i * 2.05
            y0 = CF + 1.45 + j * 0.92
            c = palette[k.rng.choice([0, 0, 1, 1, 1, 2, 3, 4, 4, 5, 5, 6])]
            k.box((x0, y0, zt - 0.01), (x0 + 1.95, y0 + 0.84, zt), 'screen', tint(c, 0.55 + 0.6 * k.rng.random()), only=['+z'])
    k.light('area', (0, CF + 2.8, ROOM_BACK + 0.4), (0, -0.1, 1), SCREEN, 420.0, size=22.0, size_y=2.4, spread=math.radians(170))
    # ceiling troffers
    for x in (-11.2, -3.7, 3.7, 11.2):
        for z in (CZ - 3.0, CZ - 9.0):
            k.box((x - 0.9, CT - 0.012, z - 0.18), (x + 0.9, CT - 0.008, z + 0.18), 'lamp', tint(COOL, 0.07), only=['-y'])
            k.light('area', (x, CT - 0.05, z), (0, -1, 0), COOL, 55.0, size=1.8, size_y=0.36, spread=math.radians(140))
    # two console rows facing the hall
    for row, (z, lift) in enumerate(((CZ - 2.0, 0.0), (CZ - 6.2, 0.45))):
        if lift:
            k.box((-13.5, CF, z - 1.6), (13.5, CF + lift, z + 1.2), 'steel', (0.05, 0.055, 0.06), skip=('-y',))
        y = CF + lift
        k.cbox((-13.0, y, z - 0.45), (13.0, y + 0.74, z + 0.45), 'steel', (0.07, 0.075, 0.085), 0.03, skip=('-y',))
        k.box((-13.0, y + 0.74, z - 0.5), (13.0, y + 0.78, z + 0.5), 'steel', (0.16, 0.165, 0.17))
        for i in range(9):
            x = -12.0 + i * 3.0
            # monitor pair, backs to the hall
            for dx in (-0.6, 0.6):
                k.cbox((x + dx - 0.5, y + 0.86, z + 0.22), (x + dx + 0.5, y + 1.46, z + 0.27), 'steel', BLACK, 0.01)
                k.box((x + dx - 0.46, y + 0.9, z + 0.2), (x + dx + 0.46, y + 1.42, z + 0.22), 'screen',
                      tint(SCREEN, 0.5 + 0.5 * k.rng.random()), only=['-z'])
                k.box((x + dx - 0.05, y + 0.78, z + 0.24), (x + dx + 0.05, y + 0.9, z + 0.3), 'steel', BLACK)
            # chair
            k.cyl((x, y, z - 1.0), (x, y + 0.42, z - 1.0), 0.04, 'metal', BARE, n=6)
            k.cbox((x - 0.26, y + 0.42, z - 1.26), (x + 0.26, y + 0.52, z - 0.74), 'rubber', (0.03, 0.03, 0.035), 0.03)
            k.cbox((x - 0.24, y + 0.52, z - 1.3), (x + 0.24, y + 1.2, z - 1.2), 'rubber', (0.03, 0.03, 0.035), 0.03)
        k.light('area', (0, y + 1.5, z - 0.2), (0, -0.4, -1), SCREEN, 60.0, size=24.0, size_y=0.5, spread=math.radians(160))
    # cantilever brackets and soffit
    for x in (-CX + 0.15, -8.0, 0.0, 8.0, CX - 0.15):
        k.ibeam((x, CF - 0.72, BACK), (x, CF - 0.72, CZ - 0.1), 0.44, 0.3, 'steel', GRAPHITE, up=(0, 1, 0))
        k.rhs((x, CF - 0.9, CZ - 1.0), (x, FRAME_TOP + 0.5, BACK + 0.15), 0.26, 0.3, 'steel', GRAPHITE, up=(1, 0, 0))
        k.cbox((x - 0.3, FRAME_TOP + 0.1, BACK), (x + 0.3, CF - 0.5, BACK + 0.1), 'steel', MID_GREY, 0.01, skip=('-z',))
    for x in (-12.0, -4.0, 4.0, 12.0):
        k.cyl((x, CF - 0.56, CZ - 4.2), (x, CF - 0.5, CZ - 4.2), 0.3, 'steel', GRAPHITE, n=14, caps=(True, False))
        k.cyl((x, CF - 0.565, CZ - 4.2), (x, CF - 0.56, CZ - 4.2), 0.24, 'lamp', tint(COOL, 0.6), n=14, caps=(True, False))
        k.light('spot', (x, CF - 0.6, CZ - 4.2), (0, -1, 0.12), COOL, 9000.0, size=0.2, spread=math.radians(105), blend=0.7)
    # floods under the front edge wash the cargo lock
    for x in (-11.0, -3.7, 3.7, 11.0):
        flood(k, (x, CF - 0.5, CZ - 0.6), (0.0, -0.62, -0.78), SODIUM, 14000.0, spread=96)
    # side doors to the stair and lift landings
    for s in (-1, 1):
        with facing(k, (s * (CX + 0.2), CF, BACK + 0.85), (s, 0, 0)):
            hatch(k, 1.0, 2.05, '调度 DISPATCH', tint(SHIP_GREY, 0.9))
        beacon(k, (s * (CX - 1.0), CT + 0.4, front(CT) + 0.1), (0, 0, 1), power=5000.0)
    # roof plant: two cable trunks up to the roof steel
    for x in (-10.0, 10.0):
        k.box((x - 0.5, CT + 0.4, BACK), (x + 0.5, 17.0, BACK + 0.5), 'steel', MID_GREY, skip=('-z', '-y'))
        for y in np.arange(CT + 1.5, 16.5, 2.4):
            k.box((x - 0.55, y, BACK), (x + 0.55, y + 0.08, BACK + 0.55), 'steel', GRAPHITE, skip=('-z',))


L1 = BACK + 0.85            # stair lane against the wall
L2 = BACK + 2.15
TX0, TX1 = 19.6, 19.6 + 14 * GOING      # flight run
LAND = 1.35


def stair_tower(k):
    """Dog-leg stair from the deck to the dispatch room, six 2.7 m flights."""
    lvl = [FLOOR + 2.7 * i for i in range(7)]
    for i in range(6):
        if i % 2 == 0:
            stair(k, (TX1, lvl[i], L1), (-1, 0, 0), 15, width=1.1, rails=(True, False))
        else:
            stair(k, (TX0, lvl[i], L2), (1, 0, 0), 15, width=1.1, rails=(True, True))
    # landings: odd levels on the west end, even levels on the east
    for i in range(1, 7):
        y = lvl[i]
        if i % 2 == 1:
            deck_plate(k, (TX0 - LAND, BACK + 0.25), (TX0, BACK + 2.75), y)
            rail(k, [(TX0, y, BACK + 2.72), (TX0 - LAND + 0.04, y, BACK + 2.72), (TX0 - LAND + 0.04, y, BACK + 0.3)])
        else:
            deck_plate(k, (TX1, BACK + 0.25), (TX1 + LAND, BACK + 2.75), y)
            if i == 2:
                rail(k, [(TX1, y, BACK + 2.72), (TX1 + LAND, y, BACK + 2.72)])
            elif i == 6:
                rail(k, [(TX1 + LAND - 0.04, y, BACK + 0.3), (TX1 + LAND - 0.04, y, BACK + 2.72), (TX1, y, BACK + 2.72)])
            else:
                rail(k, [(TX1, y, BACK + 2.72), (TX1 + LAND - 0.04, y, BACK + 2.72), (TX1 + LAND - 0.04, y, BACK + 0.3)])
    # top walkway to the dispatch door
    y = lvl[6]
    deck_plate(k, (CX + 0.2, BACK + 0.25), (TX1, BACK + 1.45), y)
    rail(k, [(TX1, y, BACK + 1.42), (CX + 0.26, y, BACK + 1.42)])
    # tower steel
    px = (TX0 - LAND - 0.12, TX1 + LAND + 0.12)
    pz = (BACK + 0.14, BACK + 2.86)
    for x in px:
        for z in pz:
            k.rhs((x, FLOOR, z), (x, lvl[6] + 1.2, z), 0.16, 0.16, 'steel', SHIP_GREY, up=(1, 0, 0))
            k.cbox((x - 0.2, FLOOR, z - 0.2), (x + 0.2, FLOOR + 0.03, z + 0.2), 'steel', MID_GREY, 0.008)
    for i in range(1, 7):
        y = lvl[i] - 0.33
        for x in px:
            k.channel((x, y, pz[0]), (x, y, pz[1]), 0.18, 0.07, 'steel', SHIP_GREY, up=(0, 1, 0))
        k.channel((px[0], y, pz[1]), (px[1], y, pz[1]), 0.18, 0.07, 'steel', SHIP_GREY, up=(0, 1, 0))
    for i in range(6):
        for x in px:
            a, b = (pz[0], pz[1]) if i % 2 == 0 else (pz[1], pz[0])
            k.tube([(x, lvl[i] + 0.1, a), (x, lvl[i + 1] - 0.45, b)], 0.022, 'steel', MID_GREY, n=6, caps=(False, False))
    with facing(k, (px[1] + 0.085, FLOOR + 1.7, BACK + 1.5), (1, 0, 0)):
        placard(k, ['调度中心', 'DISPATCH  ↑'], 1.5, 0.6, plate=BLUE)


def lift(k):
    """Open goods lift between the deck, the gallery and the dispatch level."""
    x0, x1, z0, z1 = -25.2, -19.4, BACK + 0.3, BACK + 4.3
    top = CF + 3.2
    for x in (x0, x1):
        for z in (z0, z1):
            k.ibeam((x, FLOOR, z), (x, top, z), 0.24, 0.24, 'steel', SHIP_GREY, up=(1, 0, 0))
    for x in (x0, x1):
        k.ibeam((x, top - 0.15, z0), (x, top - 0.15, z1), 0.3, 0.2, 'steel', SHIP_GREY)
        for y in (MEZZ - 0.3, CF - 0.3, -5.2):
            k.channel((x, y, z0), (x, y, z1), 0.16, 0.06, 'steel', SHIP_GREY, up=(0, 1, 0))
        # guide rails
        k.box((x - 0.04 if x < -22 else x - 0.1, FLOOR, (z0 + z1) / 2 - 0.05), (x + 0.1 if x < -22 else x + 0.04, top - 0.3, (z0 + z1) / 2 + 0.05), 'metal', BARE)
    for z in (z0, z1):
        k.ibeam((x0, top - 0.15, z), (x1, top - 0.15, z), 0.3, 0.2, 'steel', SHIP_GREY)
        for i, (a, b) in enumerate(((FLOOR + 0.3, MEZZ - 0.4), (MEZZ, CF - 0.4))):
            if z == z0:
                k.tube([(x0, a, z), (x1, b, z)], 0.022, 'steel', MID_GREY, n=6, caps=(False, False))
                k.tube([(x1, a, z), (x0, b, z)], 0.022, 'steel', MID_GREY, n=6, caps=(False, False))
    # winch and sheaves
    k.cbox((x0 + 0.6, top, z0 + 0.4), (x0 + 2.6, top + 0.9, z0 + 1.6), 'steel', ORANGE, 0.04)
    k.cyl((x0 + 2.6, top + 0.45, z0 + 1.0), (x0 + 4.2, top + 0.45, z0 + 1.0), 0.42, 'steel', GRAPHITE, n=14)
    k.cyl((x0 + 4.2, top + 0.45, z0 + 1.0), (x0 + 5.0, top + 0.45, z0 + 1.0), 0.3, 'steel', MID_GREY, n=12)
    # car parked at the deck
    cy = FLOOR + 0.3
    k.box((x0 + 0.25, cy - 0.22, z0 + 0.25), (x1 - 0.25, cy, z1 - 0.15), 'steel', GRAPHITE, skip=('+y',))
    k.box((x0 + 0.25, cy, z0 + 0.25), (x1 - 0.25, cy + 0.012, z1 - 0.15), 'tread', tint(GALV, 0.6), skip=('-y',))
    k.box((x0 + 0.25, cy - 0.22, z1 - 0.16), (x1 - 0.25, cy + 0.012, z1 - 0.15), 'hazard', ORANGE, only=['+z'])
    cage = [(x0 + 0.3, z0 + 0.3), (x1 - 0.3, z0 + 0.3), (x1 - 0.3, z1 - 0.2), (x0 + 0.3, z1 - 0.2)]
    for x, z in cage:
        k.rhs((x, cy, z), (x, cy + 2.5, z), 0.08, 0.08, 'steel', YELLOW, up=(1, 0, 0))
    ring = [(x, cy + 2.5, z) for x, z in cage] + [(cage[0][0], cy + 2.5, cage[0][1])]
    k.tube(ring, 0.04, 'steel', YELLOW, n=6)
    rail(k, [(cage[3][0], cy, cage[3][1]), (cage[0][0], cy, cage[0][1]), (cage[1][0], cy, cage[1][1]), (cage[2][0], cy, cage[2][1])], kick=False)
    for y in (cy + 0.55, cy + 1.05):
        k.tube([(cage[3][0], y, cage[3][1]), (cage[2][0], y, cage[2][1])], 0.022, 'steel', RED, n=6)
    for x, z in ((x0 + 1.5, z0 + 1.2), (x1 - 1.5, z0 + 1.2), (x0 + 1.5, z1 - 1.2), (x1 - 1.5, z1 - 1.2)):
        k.cyl((x, cy + 2.5, z), (x, top - 0.3, z), 0.012, 'metal', BARE, n=5, caps=(False, False))
    # counterweight against the wall
    k.cbox((x0 + 1.4, -5.6, BACK + 0.02), (x1 - 1.4, -3.4, BACK + 0.26), 'steel', OXIDE, 0.02, skip=('-z',))
    for y in np.arange(-5.4, -3.5, 0.22):
        k.box((x0 + 1.38, y, BACK + 0.02), (x1 - 1.38, y + 0.015, BACK + 0.27), 'steel', BLACK, skip=('-z',))
    # call post
    k.cbox((x1 + 0.5, FLOOR, z1 - 0.3), (x1 + 0.8, FLOOR + 1.25, z1 - 0.05), 'steel', YELLOW, 0.02)
    k.cyl((x1 + 0.65, FLOOR + 1.0, z1 - 0.05), (x1 + 0.65, FLOOR + 1.0, z1 - 0.02), 0.05, 'screen', (0.1, 0.85, 0.25), n=8)
    # upper landing to the dispatch room
    deck_plate(k, (-CX - 0.2, BACK + 0.25), (x1 - 0.1, BACK + 1.45), CF)
    rail(k, [(x1 - 0.1, CF, BACK + 1.42), (-CX - 0.26, CF, BACK + 1.42)])
    with facing(k, ((x0 + x1) / 2, top + 1.35, z1 + 0.02), (0, 0, 1)):
        placard(k, ['货梯 L1', 'GOODS LIFT  3 t'], 2.6, 0.9, plate=tint(BLACK, 2.0))


def galleries(k):
    """Aft gallery at the mezzanine level, either side of the cargo lock."""
    y = MEZZ
    for x0, x1 in ((TX1 + LAND, WALL - 2.6), (-WALL + 2.6, -25.3)):
        deck_plate(k, (x0, BACK), (x1, BACK + 2.6), y)
        rail(k, [(x0, y, BACK + 2.56), (x1, y, BACK + 2.56)])
        for x in np.arange(min(x0, x1) + 2.0, max(x0, x1) - 1.0, 7.0):
            k.rhs((x, y - 0.26, BACK + 2.4), (x, y - 2.3, BACK + 0.12), 0.1, 0.14, 'steel', SHIP_GREY, up=(1, 0, 0))
            k.ibeam((x, y - 0.14, BACK), (x, y - 0.14, BACK + 2.6), 0.2, 0.12, 'steel', SHIP_GREY)
            k.cyl((x, y - 0.33, BACK + 1.4), (x, y - 0.27, BACK + 1.4), 0.12, 'lamp', tint(SODIUM, 0.35), n=10, caps=(True, False))
            k.light('spot', (x, y - 0.4, BACK + 1.4), (0, -1, 0.1), SODIUM, 2200.0, size=0.1, spread=math.radians(130), blend=0.8)
    with facing(k, (0, 0, BACK + 0.06), (0, 0, 1)):
        for x, label in ((44.0, '甲板通道 A3'), (-44.0, '甲板通道 A4')):
            with k.at(x, MEZZ, 0):
                hatch(k, 1.1, 2.1, label)
        for x, label in ((33.0, '乘员气闸 A1'), (-33.0, '乘员气闸 A2')):
            with k.at(x, FLOOR, 0):
                hatch(k, 1.2, 2.2, label)
        with k.at(36.4, FLOOR, 0):
            cabinet(k, 1.6, 2.1, 0.5, doors=2)
        with k.at(-36.6, FLOOR, 0):
            cabinet(k, 1.0, 2.0, 0.45, tone=tint(ORANGE, 0.9))


def build(k):
    wall(k)
    cargo_door(k)
    control_room(k)
    stair_tower(k)
    lift(k)
    galleries(k)
