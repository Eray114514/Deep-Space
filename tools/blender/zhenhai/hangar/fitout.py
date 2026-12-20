"""Galleries, stairs, wall services, secondary lighting and signage."""
import math

import numpy as np

from kit import (AMBER, BARE, BEACON, BLACK, BLUE, COOL, COPPER, GALV, GRAPHITE, GREEN, MID_GREY, ORANGE, OXIDE,
                 PALE_GREY, RED, RUBBER, SCREEN, SHIP_GREY, SODIUM, WHITE, YELLOW, tint)
from plan import *
from shell import facing, panels, ribs
from parts import (rail, stair, deck_plate, hatch, cabinet, pipe, valve, flood, placard, tray, duct, ladder, bollard)

GX = WALL - 2.6            # hall edge of the side galleries
STAIRS = (-24.0, -176.0)   # foot of each stair, climbing toward -Z
RUN = 14 * GOING
PIPES = WALL - 1.42        # services run in front of the column flanges


def side_gallery(k):
    """+X gallery with two stairs down to the deck."""
    y = MEZZ
    z_front = -9.0
    spans = [z_front] + [z for z in sorted(FRAMES, reverse=True)] + [BACK]
    for a, b in zip(spans[:-1], spans[1:]):
        deck_plate(k, (GX, b), (WALL, a), y)
    for z in FRAMES:
        k.ibeam((GX, y - 0.36, z), (WALL - 1.1, y - 0.36, z), 0.24, 0.16, 'steel', SHIP_GREY)
        k.rhs((GX + 0.12, y - 0.48, z), (WALL - 1.12, y - 2.3, z), 0.12, 0.14, 'steel', SHIP_GREY, up=(0, 0, 1))
        k.cyl((GX + 1.0, y - 0.55, z + 0.5), (GX + 1.0, y - 0.25, z + 0.5), 0.11, 'steel', GRAPHITE, n=10, caps=(True, False))
        k.cyl((GX + 1.0, y - 0.555, z + 0.5), (GX + 1.0, y - 0.55, z + 0.5), 0.09, 'lamp', tint(SODIUM, 0.3), n=10, caps=(True, False))
        k.light('spot', (GX + 1.0, y - 0.6, z + 0.5), (-0.15, -1, 0), SODIUM, UNDER_W, size=0.1, spread=math.radians(135), blend=0.8)
    # guard rail on the hall side, open at the stair heads
    cuts = [z_front]
    for z in STAIRS:
        cuts += [z - 2 * RUN - 1.3, z - 2 * RUN - 2.6]
    cuts.append(BACK + 2.56)
    for a, b in zip(cuts[0::2], cuts[1::2]):
        rail(k, [(GX + 0.04, y, a), (GX + 0.04, y, b)])
    rail(k, [(GX + 0.04, y, z_front + 0.04), (WALL - 0.1, y, z_front + 0.04)])
    # the bays are open behind the gallery
    rail(k, [(WALL - 0.05, y, BAY_Z[1] - 0.5), (WALL - 0.05, y, BAY_Z[0] + 0.5)])
    for z0 in STAIRS:
        xs = GX - 0.62
        mid = stair(k, (xs, FLOOR, z0), (0, 0, -1), 15, rails=(True, True))
        deck_plate(k, (xs - 0.6, mid[2] - 1.3), (xs + 0.6, mid[2]), mid[1])
        rail(k, [(xs - 0.56, mid[1], mid[2]), (xs - 0.56, mid[1], mid[2] - 1.3)], post=1.3)
        rail(k, [(xs + 0.56, mid[1], mid[2]), (xs + 0.56, mid[1], mid[2] - 1.3)], post=1.3)
        top = stair(k, (xs, mid[1], mid[2] - 1.3), (0, 0, -1), 15, rails=(True, True))
        deck_plate(k, (xs - 0.6, top[2] - 1.3), (GX, top[2]), y)
        rail(k, [(xs - 0.56, y, top[2]), (xs - 0.56, y, top[2] - 1.26), (GX, y, top[2] - 1.26)], post=1.3)
        for z, yy in ((mid[2] - 0.1, mid[1]), (mid[2] - 1.2, mid[1]), (top[2] - 0.1, y), (top[2] - 1.2, y)):
            for x in (xs - 0.55, xs + 0.55):
                k.rhs((x, FLOOR, z), (x, yy - 0.24, z), 0.09, 0.09, 'steel', SHIP_GREY, up=(1, 0, 0))
        k.box((xs - 0.75, FLOOR, z0 + 0.1), (xs + 0.75, FLOOR + 0.004, z0 + 0.9), 'hazard', ORANGE, only=['+y'])


UNDER_W = 2400.0
FLOOD_W = 15500.0
ROOF_W = 9000.0
STRIP_W = 420.0
BAY_W = 12000.0


def services(k):
    """+X wall: pipe bundle, cable ladder, drops, wall floods, edge lights."""
    z0, z1 = BACK + 1.0, -9.5
    runs = ((-6.25, 0.17, PALE_GREY, True), (-5.74, 0.11, ORANGE, False), (-5.42, 0.085, BLUE, False), (-5.17, 0.06, BARE, False))
    for y, r, col, lag in runs:
        pipe(k, [(PIPES, y, z0), (PIPES, y, z1)], r, col, 'metal' if col is BARE else 'steel', flanges=7.5, lag=lag)
    k.tube([(PIPES + 0.3, -7.05, z0), (PIPES + 0.3, -7.05, z1)], 0.075, 'steel', RED, n=8)
    tray(k, (PIPES - 0.1, 13.0, z0), (PIPES - 0.1, 13.0, z1), 0.6, cables=5)
    for i, z in enumerate(FRAMES):
        # pipe hanger and tray arm on every column
        k.box((PIPES - 0.3, -6.52, z - 0.06), (WALL - 1.1, -6.44, z + 0.06), 'steel', GRAPHITE)
        k.rhs((PIPES - 0.25, -6.5, z), (PIPES - 0.25, -4.95, z), 0.06, 0.06, 'steel', GRAPHITE, up=(1, 0, 0))
        k.box((PIPES - 0.3, -5.0, z - 0.04), (WALL - 1.1, -4.94, z + 0.04), 'steel', GRAPHITE)
        k.box((PIPES + 0.2, -7.2, z - 0.04), (WALL - 1.1, -7.14, z + 0.04), 'steel', GRAPHITE)
        k.box((PIPES - 0.45, 12.86, z - 0.05), (WALL - 1.1, 12.93, z + 0.05), 'steel', GRAPHITE)
        k.rhs((PIPES - 0.4, 12.9, z), (WALL - 1.12, 12.2, z), 0.05, 0.05, 'steel', GRAPHITE, up=(0, 0, 1))
        # Under the foot of the arch, clear of the pipe rack.
        flood(k, (59.6, .35, z), (-0.5, -0.86, 0.0), SODIUM, FLOOD_W, spread=98)
        flood(k, (WALL - 1.1, 21.9, z), (-0.84, 0.54, 0.0), (.35, .58, 1), ROOF_W, spread=124)
        if i % 2 == 0:
            # conduit drop to a junction box at hand height
            zc = z + 0.22
            k.tube([(WALL - 1.14, 12.9, zc), (WALL - 1.14, FLOOR + 1.75, zc)], 0.028, 'metal', GALV, n=6)
            for y in np.arange(FLOOR + 3.0, 12.5, 2.2):
                k.box((WALL - 1.19, y, zc - 0.05), (WALL - 1.1, y + 0.04, zc + 0.05), 'metal', BARE)
            k.cbox((WALL - 1.3, FLOOR + 1.4, zc - 0.2), (WALL - 1.1, FLOOR + 1.8, zc + 0.2), 'steel', MID_GREY, 0.015)
            k.cyl((WALL - 1.3, FLOOR + 1.6, zc), (WALL - 1.33, FLOOR + 1.6, zc), 0.03, 'screen', (0.1, 0.85, 0.25), n=8)
        else:
            # fire point
            k.cbox((WALL - 1.42, FLOOR + 1.45, z - 0.3), (WALL - 1.1, FLOOR + 2.25, z + 0.3), 'steel', RED, 0.02)
            k.tube([(WALL - 1.12, FLOOR + 2.25, z + 0.2), (WALL - 1.12, -7.05, z + 0.2), (PIPES + 0.3, -7.05, z + 0.2)], 0.03, 'steel', RED, n=6, bend=0.1)
    # valve stations on the bundle
    for z in (-36.5, -96.5, -186.5):
        valve(k, (PIPES, -5.74, z), (0, 0, 1), 0.11, RED, wheel=(-1, 0, 0))
        valve(k, (PIPES, -5.42, z + 1.2), (0, 0, 1), 0.085, BLUE, wheel=(-1, 0, 0))
    # amber marker strip on the plinth between columns
    spans = [BACK] + sorted(FRAMES) + [FRONT]
    for a, b in zip(spans[:-1], spans[1:]):
        if BAY_Z[0] - 0.01 < a and b < BAY_Z[1] + 0.01:
            continue
        a2, b2 = a + 0.7, b - 0.7
        if b2 - a2 < 1.5:
            continue
        k.box((WALL - 0.165, FLOOR + 0.17, a2), (WALL - 0.16, FLOOR + 0.23, b2), 'lamp', tint(AMBER, 0.2), only=['-x'])
        k.light('area', (WALL - 0.2, FLOOR + 0.2, (a2 + b2) / 2), (-1, -0.15, 0), AMBER, STRIP_W * (b2 - a2) / 13.6,
                size=b2 - a2, size_y=0.06, spread=math.radians(170))


def bay_lights(k):
    """Low bay sodium fittings under the +X bay soffit."""
    for z in np.arange(BAY_Z[0] + 7.5, BAY_Z[1], 15.0):
        for x in (WALL + 6.0, WALL + 13.0, WALL + 21.0):
            y = BAY_TOP - 0.95
            k.cyl((x, y + 0.3, z), (x, BAY_TOP, z), 0.025, 'metal', GALV, n=6, caps=(False, False))
            k.cbox((x - 0.6, y, z - 0.25), (x + 0.6, y + 0.3, z + 0.25), 'steel', GRAPHITE, 0.03)
            k.box((x - 0.54, y - 0.004, z - 0.2), (x + 0.54, y, z + 0.2), 'lamp', tint(SODIUM, 0.55), only=['-y'])
            k.light('spot', (x, y - 0.06, z), (0, -1, 0), SODIUM, BAY_W, size=0.3, spread=math.radians(125), blend=0.7)


def big_door(k, w, h, label, sub):
    """Closed freight shutter standing proud of a wall, local XY, facing +Z."""
    f = 0.7
    k.box((-w / 2 - f, 0.0, 0.0), (-w / 2, h + f, 0.42), 'steel', SHIP_GREY, skip=('-z', '-y'))
    k.box((w / 2, 0.0, 0.0), (w / 2 + f, h + f, 0.42), 'steel', SHIP_GREY, skip=('-z', '-y'))
    k.box((-w / 2, h, 0.0), (w / 2, h + f, 0.42), 'steel', SHIP_GREY, skip=('-z',))
    for s in (-1, 1):
        k.box((s * (w / 2 + f), 0.02, 0.42), (s * w / 2, 2.6, 0.424), 'hazard', ORANGE, only=['+z'])
    n = 4
    hh = h / n
    for i in range(n):
        y0, y1 = i * hh + 0.015, (i + 1) * hh - 0.015
        tone = tint(SHIP_GREY, 0.88 + 0.14 * k.rng.random())
        k.cbox((-w / 2, y0, 0.0), (w / 2, y1, 0.24), 'steel', tone, 0.025, skip=('-z',))
        if i != 2:
            for y in (y0 + hh * 0.3, y0 + hh * 0.7):
                k.box((-w / 2 + 0.1, y - 0.04, 0.24), (w / 2 - 0.1, y + 0.04, 0.29), 'steel', tint(tone, 0.9), skip=('-z',))
    k.box((-w / 2 + 0.05, 0.03, 0.242), (w / 2 - 0.05, 0.28, 0.244), 'hazard', ORANGE, only=['+z'])
    with k.at(0, 2 * hh + 0.22, 0.246):
        k.text(label, hh * 0.62, 'paint', WHITE, 'latin')
    with k.at(0, 3 * hh + 0.42, 0.296):
        k.text(sub, 0.36, 'paint', WHITE, 'cjk', spacing=1.06)
    k.cbox((-0.9, h + 0.14, 0.42), (0.9, h + f - 0.14, 0.48), 'steel', tint(BLACK, 2.0), 0.015)
    for i in (-1, 0, 1):
        k.cyl((i * 0.5, h + f / 2, 0.48), (i * 0.5, h + f / 2, 0.5), 0.1, 'screen', (0.95, 0.06, 0.03), n=10, caps=(False, True))


def wall_fittings(k, side):
    """Doors, cubicles and lettering on one side wall. Not mirrored: text."""
    s = 1 if side > 0 else -1
    name = 'E' if s > 0 else 'W'
    with facing(k, (s * WALL, 0, 0), (-s, 0, 0)):          # local x = s * game z
        def Z(z):
            return s * z
        with k.at(Z(-51.5), FLOOR, 0.05):
            big_door(k, 11.0, 4.7, 'L2' if s > 0 else 'L3', '物流闸  ·  FREIGHT')
        for z, label, lvl in ((-21.5, '甲板通道 %s1' % name, FLOOR), (-201.5, '甲板通道 %s2' % name, FLOOR),
                              (-21.5, '廊道 %s3' % name, MEZZ), (-201.5, '廊道 %s4' % name, MEZZ)):
            with k.at(Z(z), lvl, 0.06):
                hatch(k, 1.1, 2.1, label)
        # zone numerals on the upper cladding, one per three frames
        for i, z in enumerate((-21.5, -66.5, -111.5, -156.5, -201.5)):
            with k.at(Z(z), 1.3, 0.046):
                k.text('%s%d' % (name, i + 1), 4.0, 'paint', tint(GRAPHITE, 1.1), 'latin')
        # cubicles and lockers at deck level
        slots = [-36.5, -40.0, -164.0, -168.5, -171.0, -191.0, -206.0]
        for j, z in enumerate(slots):
            with k.at(Z(z), FLOOR, 0.17):
                if j % 3 == 0:
                    cabinet(k, 1.8, 2.1, 0.55, doors=2)
                elif j % 3 == 1:
                    cabinet(k, 0.9, 1.9, 0.5, tone=tint(SHIP_GREY, 1.1))
                else:
                    for i in range(4):
                        with k.at((i - 1.5) * 0.46, 0, 0):
                            cabinet(k, 0.44, 1.85, 0.5, tone=tint(BLUE, 0.9), lamps=False)
        for z, lines, plate in ((-24.6, ['注意 行车作业', 'CRANE OPERATING'], YELLOW), (-198.4, ['必须佩戴护具', 'PPE REQUIRED'], BLUE),
                                (-45.0 + 0.0, ['禁止停放', 'NO PARKING'], RED)):
            with k.at(Z(z) + (0.0 if abs(z + 45) > 1 else -s * 0.0), FLOOR + 2.0, 0.17):
                placard(k, lines, 1.5, 0.75, plate=plate, ink=BLACK if plate is YELLOW else WHITE)
    # frame numbers on the column flanges
    with facing(k, (s * (WALL - 1.1 - 0.004), 0, 0), (-s, 0, 0)):
        for i, z in enumerate(FRAMES):
            with k.at(s * z, FLOOR + 2.0, 0):
                k.text('F%02d' % (i + 1), 0.36, 'paint', WHITE, 'latin')
    # bay name on the portal girder
    with facing(k, (s * (WALL - 0.124), 0, 0), (-s, 0, 0)):
        with k.at(s * (BAY_Z[0] + BAY_Z[1]) / 2, BAY_TOP - 0.42, 0):
            k.text('备件库  ·  PARTS STORE  E' if s > 0 else '燃料 · 冷却站  ·  FUEL & COOLANT  W', 0.5, 'paint', BLACK, 'cjk', spacing=1.08)


def roof_services(k):
    """Supply ducts, cable ladders and the sprinkler mains under the roof."""
    for s in (-1, 1):
        x = s * (NODES[13] - 2.0)
        duct(k, [(x, 25.2, FRONT - 3.0), (x, 25.2, BACK + 2.0)], 0.75)
        for z in np.arange(-21.5, BACK + 5, 30.0):
            k.cyl((x, 24.45, z), (x, 23.9, z), 0.42, 'metal', GALV, n=14, caps=(False, False))
            k.lathe((x, 23.5, z), (0, 1, 0), [(0.75, 0.0), (0.42, 0.4)], 'metal', GALV, n=14)
            k.cyl((x, 23.5, z), (x, 23.52, z), 0.7, 'grate', GRAPHITE, n=14, caps=(True, False))
        for z in FRAMES:
            for dx in (-0.85, 0.85):
                k.cyl((x + dx, 24.4, z), (x + dx, CHORD_HI - 0.2, z), 0.012, 'metal', BARE, n=5, caps=(False, False))
            k.box((x - 0.9, 24.36, z - 0.03), (x + 0.9, 24.42, z + 0.03), 'metal', GALV)
        xt = s * 18.5
        tray(k, (xt, 22.72, BACK + 2.0), (xt, 22.72, FRONT - 3.0), 0.7, cables=5)
        xr = s * 50.5
        k.tube([(xr, 22.78, BACK + 1.0), (xr, 22.78, FRONT - 2.0)], 0.07, 'steel', RED, n=8)
        for z in np.arange(BACK + 6.5, FRONT - 3, 7.5):
            k.cyl((xr, 22.71, z), (xr, 22.5, z), 0.02, 'metal', BARE, n=5, caps=(False, True))
        for z in FRAMES:
            k.cyl((xt, 22.75, z), (xt, CHORD_LO - 0.23, z), 0.012, 'metal', BARE, n=5, caps=(False, False))


def build(k):
    for m in (None, 'x'):
        with k.at(mirror=m):
            side_gallery(k)
            services(k)
            bay_lights(k)
    wall_fittings(k, 1)
    wall_fittings(k, -1)
    roof_services(k)
