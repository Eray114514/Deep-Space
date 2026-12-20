"""Door wall: portal frame, sill, leaf pockets and the two inner door leaves.

The leaves are authored closed, at the origin of their own nodes. The port
unseats both by up to 0.22 m along -Z, then slides DoorUpper up and DoorLower
down by 16.3 m; the lower leaf then stops 0.3 m under the sill.
"""
import math

import numpy as np

from kit import (BARE, BEACON, BLACK, COOL, GALV, GRAPHITE, GREEN, MID_GREY, ORANGE, OXIDE, PALE_GREY, RED,
                 RUBBER, SHIP_GREY, WHITE, YELLOW, tint)
from plan import *
from shell import facing, panels, ribs, louvre
from parts import rail, ladder, beacon
from shutter import armour

DEPTH = FRONT - PORTAL          # 6 m deep portal
CHAMFER = 0.8
TRAVEL = 16.3
LEAF_X = 51.0
SKIN = -0.78                    # door skin; ribs stand out to z = -1.2


def frame_solid(k):
    """Jambs and header as chamfered box girders around the aperture. The
    cladding stands 40 mm proud, so the girders sit that far back."""
    d0, d1 = -FRONT, -PORTAL
    x0 = DOOR_W + 0.04
    plan = [(x0, d0), (JAMB, d0), (JAMB, d1), (DOOR_W + CHAMFER, d1), (x0, d1 - CHAMFER + 0.04)]
    for m in (None, 'x'):
        with k.at(mirror=m):
            with k.frame((0, FLOOR, 0), (1, 0, 0), (0, 0, -1)):
                k.prism(plan, 0, DOOR_H - FLOOR, 'steel', SHIP_GREY, caps=(False, False))
                a, b = np.array(plan[3]), np.array(plan[4])
                n = np.array([(b - a)[1], -(b - a)[0]])
                n = n / np.linalg.norm(n) * 0.004
                k.quad((a[0] + n[0], a[1] + n[1], 0), (b[0] + n[0], b[1] + n[1], 0),
                       (b[0] + n[0], b[1] + n[1], DOOR_H - FLOOR), (a[0] + n[0], a[1] + n[1], DOOR_H - FLOOR),
                       'hazard', ORANGE)
    y0 = DOOR_H + 0.04
    sect = [(d0, y0), (d1 - CHAMFER + 0.04, y0), (d1, DOOR_H + CHAMFER), (d1, HEAD), (d0, HEAD)]
    with k.frame((-JAMB, 0, 0), (0, 0, -1), (0, 1, 0)):
        k.prism(sect, 0, 2 * JAMB, 'steel', SHIP_GREY, caps=(True, True))
        a, b = np.array(sect[1]), np.array(sect[2])
        n = np.array([(b - a)[1], -(b - a)[0]])
        n = n / np.linalg.norm(n) * 0.004
        k.quad((a[0] + n[0], a[1] + n[1], 0), (b[0] + n[0], b[1] + n[1], 0),
               (b[0] + n[0], b[1] + n[1], 2 * JAMB), (a[0] + n[0], a[1] + n[1], 2 * JAMB), 'hazard', ORANGE)
    # corner gussets, clear of the flight corridor
    for m in (None, 'x'):
        with k.at(mirror=m):
            k.prism([(DOOR_W, DOOR_H), (DOOR_W - 4.2, DOOR_H), (DOOR_W, DOOR_H - 4.2)], PORTAL - 0.5, PORTAL - 0.05,
                    'steel', SHIP_GREY)
            k.bolts((DOOR_W - 1.2, DOOR_H - 1.2, PORTAL - 0.5), (0, 0, -1),
                    [(a, b) for a in (-0.7, 0.0, 0.7) for b in (-0.7, 0.0, 0.7) if abs(a - b) < 1.0], 0.07, 'metal', BARE)


def reveal(k):
    """Faces of the aperture itself: cladding and the recessed frame light."""
    z0, z1, z2, z3 = PORTAL + CHAMFER + 0.02, -4.3, -3.7, FRONT
    for m in (None, 'x'):
        with k.at(mirror=m):
            with facing(k, (DOOR_W + 0.04, 0, 0), (-1, 0, 0)):        # local x = game z
                panels(k, z0, z1, FLOOR, DOOR_H, 1, 8, 'steel', SHIP_GREY, proud=0.04, jitter=0.05, back=None)
                panels(k, z2, z3, FLOOR, DOOR_H, 1, 8, 'steel', MID_GREY, proud=0.04, jitter=0.05, back=None)
                k.box((z1 + 0.08, FLOOR + 1.2, 0.0), (z2 - 0.08, DOOR_H - 0.6, 0.025), 'lamp', tint(COOL, 0.16), only=['+z'])
            for y in np.arange(FLOOR + 4.0, DOOR_H - 1, 5.6):
                k.light('area', (DOOR_W - 0.05, y, -4.0), (-1, 0, 0), COOL, FRAME_W, size=0.4, size_y=5.0,
                        spread=math.radians(160))
    # header soffit, looking down: local x = game x, local y = game z
    with k.frame((0, DOOR_H + 0.04, 0), (1, 0, 0), (0, 0, 1)):
        panels(k, -DOOR_W, DOOR_W, z0, z1, 20, 1, 'steel', SHIP_GREY, proud=0.04, jitter=0.05, back=None)
        panels(k, -DOOR_W, DOOR_W, z2, z3, 20, 1, 'steel', MID_GREY, proud=0.04, jitter=0.05, back=None)
        for i in range(20):
            x0 = -DOOR_W + 5.0 * i
            k.box((x0 + 0.3, z1 + 0.08, 0.0), (x0 + 4.7, z2 - 0.08, 0.025), 'lamp', tint(COOL, 0.16), only=['+z'])
    for x in np.arange(-45.0, 45.1, 10.0):
        k.light('area', (x, DOOR_H - 0.05, -4.0), (0, -1, 0), COOL, FRAME_W, size=5.0, size_y=0.4,
                spread=math.radians(160))


FRAME_W = 1500.0


def hall_face(k):
    """Hall side of the portal: cladding, latch rams, platforms, lettering."""
    with facing(k, (0, 0, PORTAL), (0, 0, -1)):                        # local x = -game x
        for s in (-1, 1):
            x0, x1 = (DOOR_W + CHAMFER, JAMB) if s > 0 else (-JAMB, -DOOR_W - CHAMFER)
            panels(k, x0, x1, FLOOR + 0.4, DOOR_H + CHAMFER, 1, 7, 'steel', SHIP_GREY, proud=0.04, jitter=0.05, back=None)
            k.box((x0, FLOOR, 0), (x1, FLOOR + 0.4, 0.12), 'hazard', ORANGE, skip=('-z', '-y'))
        panels(k, -JAMB, JAMB, DOOR_H + CHAMFER, HEAD, 22, 1, 'steel', SHIP_GREY, proud=0.04, jitter=0.05, back=None)
        # berth number and yard name
        with k.at(0, 17.75, 0.045):
            k.text('D04', 3.3, 'paint', WHITE, 'latin')
        with k.at(27.0, 18.25, 0.045):
            k.text('镇海船坞', 2.3, 'paint', WHITE, 'cjk', spacing=1.08)
        with k.at(-27.0, 18.6, 0.045):
            k.text('ZHENHAI DOCKYARD', 1.25, 'paint', WHITE, 'latin', spacing=1.06)
        with k.at(-27.0, 17.3, 0.045):
            k.text('BERTH D04  ·  VACUUM LOCK  ·  CLEAR SPAN 100 M', 0.55, 'paint', tint(WHITE, 0.8), 'light', spacing=1.1)
        # oxide band with lock state lamps
        k.box((-JAMB, 21.5, 0.04), (JAMB, 21.86, 0.07), 'steel', OXIDE, skip=('-z',))
        # jamb numbers
        for sx in (-1, 1):
            with k.at(sx * (DOOR_W + CHAMFER + JAMB) / 2, -2.2, 0.045):
                k.text('04', 2.5, 'paint', WHITE, 'latin')
            with k.at(sx * (DOOR_W + CHAMFER + JAMB) / 2, -3.0, 0.045):
                k.text('门框 JAMB ' + ('L' if sx > 0 else 'R'), 0.3, 'paint', tint(WHITE, 0.8), 'cjk')
        for i in range(-4, 5):
            k.cyl((i * 1.1, 17.0, 0.1), (i * 1.1, 17.0, 0.13), 0.1, 'screen', tint(GREEN, 2.2), n=10, caps=(False, True))
        k.cbox((-5.6, 16.84, 0.03), (5.6, 17.16, 0.1), 'steel', GRAPHITE, 0.02)
    # door drive along the header: shaft, pillow blocks, gear motors
    y, z = 20.75, PORTAL - 0.55
    k.tube([(-48.5, y, z), (48.5, y, z)], 0.16, 'metal', BARE, n=12)
    for x in np.arange(-48.0, 48.1, 8.0):
        k.cbox((x - 0.3, y - 0.42, PORTAL - 0.9), (x + 0.3, y + 0.3, PORTAL), 'steel', GRAPHITE, 0.03)
        k.cyl((x - 0.34, y, z), (x + 0.34, y, z), 0.26, 'steel', ORANGE, n=12)
    for x in (-40.0, 40.0):
        k.cbox((x - 1.5, y - 0.9, PORTAL - 1.5), (x + 1.5, y + 0.8, PORTAL), 'steel', ORANGE, 0.05)
        k.cyl((x + 1.5, y + 0.1, z - 0.3), (x + 3.6, y + 0.1, z - 0.3), 0.5, 'steel', GRAPHITE, n=16)
        for j in range(9):
            a = x + 1.75 + j * 0.2
            k.cyl((a, y + 0.1, z - 0.3), (a + 0.05, y + 0.1, z - 0.3), 0.56, 'steel', tint(GRAPHITE, 1.3), n=16)
        k.cbox((x + 3.6, y - 0.3, z - 0.75), (x + 4.1, y + 0.5, z + 0.15), 'steel', MID_GREY, 0.03)
        k.cbox((x - 1.2, y - 1.35, PORTAL - 1.25), (x + 1.2, y - 0.9, PORTAL), 'steel', GRAPHITE, 0.03)
    for s in (-1, 1):
        x = s * 49.4
        k.cyl((x, y, PORTAL - 1.0), (x, y, PORTAL), 1.15, 'steel', GRAPHITE, n=20)
        k.cyl((x, y, PORTAL - 1.08), (x, y, PORTAL - 1.0), 0.4, 'metal', BARE, n=12)
        k.bolts((x, y, PORTAL - 1.0), (0, 0, -1), [(0.85 * math.cos(t), 0.85 * math.sin(t)) for t in np.arange(0, 6.28, 0.5236)],
                0.05, 'metal', BARE)
    for m in (None, 'x'):
        with k.at(mirror=m):
            jamb_fitout(k)


def jamb_fitout(k):
    """Equipment on the hall face of the +X jamb."""
    zf = PORTAL - 0.04
    xm = (DOOR_W + CHAMFER + JAMB) / 2
    # latch rams: hydraulic cylinders driving cross bolts into the leaves
    for y in (-7.0, 8.0):
        k.cbox((51.2, y - 0.75, zf - 0.85), (54.6, y + 0.75, zf), 'steel', GRAPHITE, 0.04)
        k.cyl((51.0, y, zf - 1.3), (54.2, y, zf - 1.3), 0.42, 'steel', ORANGE, n=16)
        k.cyl((54.2, y, zf - 1.3), (54.5, y, zf - 1.3), 0.5, 'steel', GRAPHITE, n=16)
        k.cyl((50.2, y, zf - 1.3), (51.0, y, zf - 1.3), 0.2, 'metal', BARE, n=12)
        k.cyl((50.95, y, zf - 1.3), (51.1, y, zf - 1.3), 0.5, 'steel', GRAPHITE, n=16)
        for dy in (-0.5, 0.5):
            k.cbox((51.6, y + dy - 0.08, zf - 1.75), (52.0, y + dy + 0.08, zf), 'steel', GRAPHITE, 0.02)
            k.cbox((53.4, y + dy - 0.08, zf - 1.75), (53.8, y + dy + 0.08, zf), 'steel', GRAPHITE, 0.02)
        # accumulator bottles and hard line
        for i in range(3):
            x = 52.0 + i * 0.62
            k.lathe((x, y + 1.0, zf - 0.4), (0, 1, 0), [(0.0, 0.0), (0.2, 0.06), (0.24, 0.2), (0.24, 1.5), (0.2, 1.64), (0.06, 1.7), (0.06, 1.8), (0.0, 1.8)],
                    'steel', tint(BLACK, 2.0), n=12)
            k.box((x - 0.27, y + 1.9, zf - 0.68), (x + 0.27, y + 1.96, zf), 'steel', GRAPHITE)
        k.tube([(52.0, y + 2.85, zf - 0.4), (52.0, y + 3.15, zf - 0.4), (54.6, y + 3.15, zf - 0.4), (54.6, y + 0.3, zf - 0.4),
                (54.6, y + 0.3, zf - 1.3)], 0.035, 'metal', BARE, n=8, bend=0.12)
        # service platform and its guard rail
        if y < 0:
            # hatch for the ladder to the upper platform
            k.box((50.9, y - 1.0, zf - 2.3), (53.4, y - 0.92, zf), 'tread', GALV)
            k.box((54.4, y - 1.0, zf - 2.3), (JAMB, y - 0.92, zf), 'tread', GALV)
            k.box((53.4, y - 1.0, zf - 2.3), (54.4, y - 0.92, zf - 1.1), 'tread', GALV)
        else:
            k.box((50.9, y - 1.0, zf - 2.3), (JAMB, y - 0.92, zf), 'tread', GALV)
        k.channel((50.9, y - 1.08, zf - 2.3), (JAMB, y - 1.08, zf - 2.3), 0.2, 0.08, 'steel', GRAPHITE, up=(0, 1, 0))
        for x in (51.2, 54.7):
            k.rhs((x, y - 1.0, zf - 2.2), (x, y - 2.7, zf - 0.05), 0.08, 0.08, 'steel', GRAPHITE, up=(1, 0, 0))
        rail(k, [(50.95, y - 0.92, zf - 0.1), (50.95, y - 0.92, zf - 2.25), (JAMB - 0.05, y - 0.92, zf - 2.25), (JAMB - 0.05, y - 0.92, zf - 0.1)])
    # caged ladder from the deck to the upper platform
    ladder(k, 53.9, zf - 0.22, FLOOR, 7.2, cage_from=FLOOR + 2.4)
    # warning beacons and sounder
    for y in (-9.6, 4.6):
        beacon(k, (xm - 0.6, y, zf))
    k.cbox((xm + 0.4, -10.2, zf - 0.34), (xm + 1.0, -9.4, zf), 'steel', GRAPHITE, 0.03)
    k.lathe((xm + 0.7, -9.8, zf - 0.34), (0, 0, -1), [(0.12, 0.0), (0.14, 0.22), (0.3, 0.42)], 'steel', MID_GREY, n=12)
    # control cubicle at deck level
    k.cbox((51.3, FLOOR + 0.12, zf - 0.7), (52.9, FLOOR + 2.3, zf), 'steel', PALE_GREY, 0.02)
    k.box((51.2, FLOOR, zf - 0.75), (53.0, FLOOR + 0.12, zf), 'steel', GRAPHITE)
    k.box((51.42, FLOOR + 0.3, zf - 0.712), (52.05, FLOOR + 2.15, zf - 0.7), 'steel', tint(PALE_GREY, 0.9), only=['-z'])
    k.box((52.15, FLOOR + 0.3, zf - 0.712), (52.78, FLOOR + 2.15, zf - 0.7), 'steel', tint(PALE_GREY, 0.93), only=['-z'])
    k.box((51.6, FLOOR + 1.55, zf - 0.72), (51.9, FLOOR + 1.75, zf - 0.7), 'screen', (0.2, 0.75, 0.3), only=['-z'])
    for i, c in enumerate(((0.9, 0.1, 0.05), (0.9, 0.5, 0.05), (0.1, 0.8, 0.2))):
        k.cyl((52.3 + i * 0.16, FLOOR + 1.65, zf - 0.7), (52.3 + i * 0.16, FLOOR + 1.65, zf - 0.73), 0.035, 'screen', c, n=8)
    k.cyl((52.75, FLOOR + 1.2, zf - 0.7), (52.75, FLOOR + 1.2, zf - 0.78), 0.06, 'steel', RED, n=10)

def sill(k):
    """Threshold: chequer plate over the leaf pit, warning band, stud lights."""
    for i in range(40):
        x0 = -DOOR_W + 2.5 * i
        c = tint(GALV, 0.55 + 0.12 * k.rng.random())
        k.cbox((x0 + 0.01, FLOOR, -3.45), (x0 + 2.49, FLOOR + 0.022, FRONT), 'tread', c, 0.006, skip=('-y',))
        for z in (-3.2, -1.5):
            for dx in (0.25, 2.25):
                k.cyl((x0 + dx, FLOOR + 0.022, z), (x0 + dx, FLOOR + 0.03, z), 0.022, 'metal', BARE, n=6, caps=(False, True))
    k.box((-DOOR_W, FLOOR, -5.25), (DOOR_W, FLOOR + 0.004, -3.5), 'hazard', ORANGE, only=['+y'])
    k.box((-DOOR_W, FLOOR, -5.42), (DOOR_W, FLOOR + 0.004, -5.3), 'paint', WHITE, only=['+y'])
    for x in np.arange(-47.5, 47.6, 5.0):
        k.cyl((x, FLOOR, -6.1), (x, FLOOR + 0.02, -6.1), 0.19, 'steel', GRAPHITE, n=12, caps=(False, True))
        k.cyl((x, FLOOR + 0.02, -6.1), (x, FLOOR + 0.028, -6.1), 0.12, 'beacon', tint(BEACON, 0.5), n=12, caps=(False, True))
        k.light('point', (x, FLOOR + 0.2, -6.1), (0, 1, 0), BEACON, 500.0, size=0.1, group='beacon')
    # edge angle of the pit
    k.box((-LEAF_X, FLOOR - 0.12, FRONT - 0.02), (LEAF_X, FLOOR + 0.022, FRONT + 0.04), 'metal', GALV, skip=('-y', '-z'))


def pockets(k):
    """What shows of the leaf pockets through the running gaps."""
    dark = (0.03, 0.031, 0.034)
    zf = FRONT + 0.04
    k.quad((-LEAF_X - 0.3, -34, zf), (LEAF_X + 0.3, -34, zf), (LEAF_X + 0.3, FLOOR - 0.12, zf), (-LEAF_X - 0.3, FLOOR - 0.12, zf), 'void', dark)
    k.quad((-LEAF_X - 0.3, DOOR_H, zf), (LEAF_X + 0.3, DOOR_H, zf), (LEAF_X + 0.3, 34, zf), (-LEAF_X - 0.3, 34, zf), 'void', dark)
    for m in (None, 'x'):
        with k.at(mirror=m):
            k.quad((DOOR_W, FLOOR, zf), (LEAF_X + 0.3, FLOOR, zf), (LEAF_X + 0.3, DOOR_H, zf), (DOOR_W, DOOR_H, zf), 'void', dark)
            k.quad((LEAF_X + 0.3, -34, zf), (LEAF_X + 0.3, -34, -0.6), (LEAF_X + 0.3, 34, -0.6), (LEAF_X + 0.3, 34, zf), 'void', dark)
            # guide rail in the channel
            k.box((LEAF_X + 0.12, -34, -1.02), (LEAF_X + 0.3, 34, -0.8), 'metal', GALV, skip=('+x', '+y', '-y'))


def leaf(k, upper):
    """Inner half of one door leaf, closed. Local y runs away from the seam."""
    sy = 1 if upper else -1
    H = 16.6
    finishes = {'dark': ('steel', GRAPHITE), 'gap': ('rubber', BLACK), 'hull': ('steel', SHIP_GREY),
                'pale': ('steel', PALE_GREY), 'rail': ('metal', GALV), 'oxide': ('steel', OXIDE),
                'orange': ('steel', ORANGE), 'hazard': ('hazard', ORANGE),
                'ice': ('lamp', (.04, .35, .55)), 'amber': ('screen', (1, .32, .03))}

    def plate(points, h, finish):
        k.prism(points, 0, h * .42, *finishes[finish], caps=(False, True))

    with facing(k, (0, 0, SKIN), (0, 0, -1)), k.at(mirror=None if upper else 'y'):
        k.box((-LEAF_X, 0, -.18), (LEAF_X, H, 0), 'steel', BLACK, skip=('-z',))
        for side in (None, 'x'):
            with k.at(mirror=side):
                armour(plate)
                for x in (1.3, 29.9, 48.8):
                    k.cyl((x, 2.68, .404), (x, 2.68, .428), .28, 'beacon', BEACON, n=12)
                    k.bolts((x, 2.68, .405), (0, 0, 1), [(-.56, 0), (.56, 0)], .088, 'metal', BARE)
    # name plates bolted over the stiffeners
    with facing(k, (0, 0, -1.2), (0, 0, -1)):
        if upper:
            k.cbox((-10.6, 4.62, -0.06), (10.6, 10.38, 0.0), 'steel', GRAPHITE, 0.02, skip=('-z',))
            with k.at(0, 5.55, 0.004):
                k.text('D04', 4.3, 'paint', WHITE, 'latin')
            k.bolts((0, 7.5, 0), (0, 0, 1), [(u, v) for u in np.arange(-10.2, 10.3, 2.04) for v in (-2.7, 2.7)], 0.04, 'metal', BARE)
        else:
            k.cbox((-13.0, -10.38, -0.06), (13.0, -4.62, 0.0), 'steel', GRAPHITE, 0.02, skip=('-z',))
            with k.at(0, -7.6, 0.004):
                k.text('镇海船坞', 2.5, 'paint', WHITE, 'cjk', spacing=1.1)
            with k.at(0, -9.55, 0.004):
                k.text('ZHENHAI DOCKYARD  ·  BERTH D04', 0.95, 'paint', tint(WHITE, 0.85), 'latin', spacing=1.08)
            k.bolts((0, -7.5, 0), (0, 0, 1), [(u, v) for u in np.arange(-12.5, 12.6, 2.5) for v in (-2.7, 2.7)], 0.04, 'metal', BARE)
    with facing(k, (0, 0, SKIN - .198), (0, 0, -1)):
        for x in (-21, 21):
            with k.at(x, 6 * sy - 0.35, 0):
                k.text('真空 · VACUUM' if upper else '勿近 · KEEP CLEAR', 0.56, 'paint', WHITE, 'cjk')


def wall(k):
    """Plate between the portal and the hall corners, and above the header."""
    with facing(k, (0, 0, FRONT), (0, 0, -1)):
        for s in (-1, 1):
            x0, x1 = (JAMB, WALL) if s > 0 else (-WALL, -JAMB)
            panels(k, x0, x1, FLOOR + 0.35, -8.0, 2, 2, 'panel', GRAPHITE, proud=0.05, jitter=0.07)
            ribs(k, x0, x1, FLOOR + 0.45, -8.1, 0.75, 'panel', tint(GRAPHITE, 0.9), proud=0.11)
            k.box((x0, FLOOR, 0), (x1, FLOOR + 0.35, 0.16), 'steel', tint(GRAPHITE, 0.8), skip=('-z', '-y'))
            k.box((x0, -8.0, 0), (x1, -7.3, 0.09), 'steel', ORANGE, skip=('-z',))
            for p, q, tone in ((-7.3, 0.2, PALE_GREY), (0.2, 6.2, PALE_GREY), (6.2, 12.2, PALE_GREY), (12.2, 17.0, MID_GREY),
                               (17.0, 24.0, GRAPHITE), (24.0, ROOF, tint(GRAPHITE, 0.85))):
                panels(k, x0, x1, p, q, 2, 1, 'panel', tone, proud=0.04, jitter=0.05)
            for y in (0.2, 6.2, 12.2):
                k.box((x0, y - 0.09, 0), (x1, y + 0.09, 0.14), 'steel', MID_GREY, skip=('-z',))
        panels(k, -JAMB, JAMB, HEAD, ROOF, 22, 1, 'panel', tint(GRAPHITE, 0.9), proud=0.04, jitter=0.06)
        for x in (-38.5, -16.5, 5.5, 27.5):
            louvre(k, x, x + 11.0, 24.2, 28.4)
    # top of the header: plate with a toe board, seen from the crane cab
    k.quad((-JAMB, HEAD, PORTAL), (JAMB, HEAD, PORTAL), (JAMB, HEAD, FRONT), (-JAMB, HEAD, FRONT), 'tread', tint(GALV, 0.5))


def build(k):
    wall(k)
    frame_solid(k)
    reveal(k)
    hall_face(k)
    sill(k)
    pockets(k)
    with k.into('DoorUpper'):
        leaf(k, True)
    with k.into('DoorLower'):
        leaf(k, False)
