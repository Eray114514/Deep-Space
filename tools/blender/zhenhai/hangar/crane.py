"""50 t double girder bridge crane, parked aft of the pad with its hook
clear of the flight corridor."""
import math

import numpy as np

from kit import (AMBER, BARE, BLACK, COOL, GALV, GRAPHITE, MID_GREY, ORANGE, OXIDE, PALE_GREY, RED, RUBBER, SHIP_GREY,
                 WHITE, YELLOW, tint)
from plan import *
from shell import facing
from parts import rail, ladder, cabinet

ZC = CRANE_Z
GZ = 2.6                    # girder offset from the bridge centre line
G0, G1 = RAIL + 0.45, RAIL + 2.25
GW = 0.9
SPAN = RUNWAY + 0.5
HOOK_Y = 4.0


def girder(k, z):
    k.box((-SPAN, G0, z - GW / 2), (SPAN, G1, z + GW / 2), 'steel', GRAPHITE)
    k.box((-SPAN, G1, z - GW / 2 - 0.06), (SPAN, G1 + 0.04, z + GW / 2 + 0.06), 'steel', SHIP_GREY)
    k.box((-SPAN, G0 - 0.04, z - GW / 2 - 0.06), (SPAN, G0, z + GW / 2 + 0.06), 'steel', SHIP_GREY)
    k.box((-SPAN + 0.5, G1 + 0.04, z - 0.05), (SPAN - 0.5, G1 + 0.13, z + 0.05), 'metal', BARE)
    for x in np.arange(-SPAN + 2.0, SPAN - 1.0, 4.0):
        for s in (-1, 1):
            k.box((x - 0.012, G0, z + s * GW / 2), (x + 0.012, G1, z + s * (GW / 2 + 0.055)), 'steel', MID_GREY)
    # Insulated actuator packs along the outer edges of the bridge.
    d = 1 if z > ZC else -1
    with facing(k, (0, G0, z + d * .48), (0, 0, d)):
        for side in (-1, 1):
            with k.at(mirror='x' if side < 0 else None):
                for x in (21, 33, 45):
                    with k.at(x=x):
                        k.prism([(0, .4), (.68, -.42), (10.4, -.42), (11.8, .97), (11.8, 1.69), (0, 1.69)],
                                0, .62, 'steel', PALE_GREY if x == 33 else ORANGE)
                        k.cbox((.9, .18, .61), (9.5, 1.22, .76), 'steel', GRAPHITE, .05)
                        k.box((1.22, .4, .76), (8.85, .58, .77), 'screen', AMBER, only=['+z'])
    # tapered ends over the trucks
    for s in (-1, 1):
        k.box((s * (SPAN - 0.02), G0 + 0.3, z - GW / 2 + 0.02), (s * SPAN, G1 - 0.02, z + GW / 2 - 0.02), 'hazard', ORANGE,
              only=['+x' if s > 0 else '-x'])


def truck(k, s):
    x = s * RUNWAY
    k.cbox((x - 0.38, RAIL + 0.12, ZC - 4.3), (x + 0.38, RAIL + 0.9, ZC + 4.3), 'steel', GRAPHITE, 0.04)
    k.box((x - s * 0.385, RAIL + 0.14, ZC - 4.25), (x - s * 0.385, RAIL + 0.88, ZC + 4.25), 'hazard', ORANGE,
          only=['-x' if s > 0 else '+x'])
    for z in (ZC - 3.5, ZC + 3.5):
        k.cyl((x - 0.2, RAIL + 0.42, z), (x + 0.2, RAIL + 0.42, z), 0.42, 'metal', BARE, n=20)
        k.cyl((x - s * 0.2, RAIL + 0.42, z), (x - s * 0.46, RAIL + 0.42, z), 0.2, 'steel', GRAPHITE, n=12)
        # travel motor
        k.cyl((x - s * 0.46, RAIL + 0.75, z), (x - s * 1.25, RAIL + 0.75, z), 0.2, 'steel', MID_GREY, n=12)
        k.cbox((x - s * 0.8, RAIL + 0.3, z - 0.22), (x - s * 0.4, RAIL + 0.95, z + 0.22), 'steel', GRAPHITE, 0.03)
    for z in (ZC - 4.3, ZC + 4.3):
        d = -1 if z < ZC else 1
        k.cyl((x, RAIL + 0.5, z), (x, RAIL + 0.5, z + d * 0.35), 0.14, 'rubber', RUBBER, n=10)
    # warning lamp, always on while the crane is powered
    k.cyl((x - s * 0.5, RAIL + 0.92, ZC), (x - s * 0.5, RAIL + 1.0, ZC), 0.1, 'steel', GRAPHITE, n=10)
    k.lathe((x - s * 0.5, RAIL + 1.0, ZC), (0, 1, 0), [(0.09, 0.0), (0.09, 0.13), (0.0, 0.2)], 'lamp', tint(AMBER, 0.5), n=10)
    k.light('point', (x - s * 0.5, RAIL + 1.1, ZC), (0, -1, 0), AMBER, 600.0, size=0.1)


def walkway(k):
    """Maintenance gangway outboard of the aft girder."""
    z0 = ZC - GZ - GW / 2
    y = G1 - 0.55
    k.box((-SPAN + 1.0, y - 0.04, z0 - 0.95), (SPAN - 1.0, y, z0), 'tread', tint(GALV, 0.6))
    k.channel((-SPAN + 1.0, y - 0.14, z0 - 0.95), (SPAN - 1.0, y - 0.14, z0 - 0.95), 0.2, 0.06, 'steel', GRAPHITE, up=(0, 1, 0))
    for x in np.arange(-SPAN + 2.0, SPAN - 1.0, 4.0):
        k.rhs((x, y - 0.06, z0 - 0.9), (x, G0 + 0.1, z0 - 0.02), 0.06, 0.06, 'steel', GRAPHITE, up=(1, 0, 0))
    rail(k, [(-SPAN + 1.0, y, z0 - 0.92), (SPAN - 1.0, y, z0 - 0.92)], post=2.0)


def trolley(k):
    x0, x1 = TROLLEY_X - 2.7, TROLLEY_X + 2.7
    base = G1 + 0.13
    for z in (ZC - GZ, ZC + GZ):
        k.ibeam((x0, base + 0.45, z), (x1, base + 0.45, z), 0.5, 0.36, 'steel', GRAPHITE)
        for x in (x0 + 0.6, x1 - 0.6):
            k.cyl((x, base + 0.24, z - 0.12), (x, base + 0.24, z + 0.12), 0.24, 'metal', BARE, n=16)
    for x in (x0 + 0.2, x1 - 0.2):
        k.ibeam((x, base + 0.5, ZC - GZ - 0.5), (x, base + 0.5, ZC + GZ + 0.5), 0.46, 0.3, 'steel', GRAPHITE)
    k.box((x0 + 0.35, base + 0.73, ZC - GZ + 0.2), (x1 - 0.35, base + 0.76, ZC + GZ - 0.2), 'tread', tint(GALV, 0.55))
    top = base + 0.76
    # main hoist: drum, gearbox, motor, brake
    k.cyl((x0 + 0.9, top + 0.62, ZC - 0.7), (x1 - 1.5, top + 0.62, ZC - 0.7), 0.52, 'steel', MID_GREY, n=20)
    for x in np.arange(x0 + 1.0, x1 - 1.6, 0.09):
        k.cyl((x, top + 0.62, ZC - 0.7), (x + 0.045, top + 0.62, ZC - 0.7), 0.545, 'metal', tint(BARE, 0.7), n=20, caps=(False, False))
    for x in (x0 + 0.8, x1 - 1.45):
        k.cbox((x - 0.1, top, ZC - 1.35), (x + 0.1, top + 1.25, ZC - 0.05), 'steel', GRAPHITE, 0.03)
    k.cbox((x1 - 1.35, top, ZC - 1.5), (x1 - 0.4, top + 1.3, ZC + 0.4), 'steel', ORANGE, 0.05)
    k.cyl((x1 - 1.35, top + 0.5, ZC + 1.0), (x0 + 1.9, top + 0.5, ZC + 1.0), 0.36, 'steel', GRAPHITE, n=16)
    for x in np.arange(x0 + 2.1, x1 - 1.5, 0.16):
        k.cyl((x, top + 0.5, ZC + 1.0), (x + 0.05, top + 0.5, ZC + 1.0), 0.4, 'steel', tint(GRAPHITE, 1.3), n=16, caps=(False, False))
    k.cyl((x0 + 1.9, top + 0.5, ZC + 1.0), (x0 + 1.4, top + 0.5, ZC + 1.0), 0.3, 'steel', RED, n=14)
    # switchgear and auxiliary hoist
    k.cbox((x0 + 0.5, top, ZC + 1.7), (x0 + 2.4, top + 1.5, ZC + 2.3), 'steel', PALE_GREY, 0.03)
    k.cyl((x1 - 2.4, top + 0.4, ZC + 2.0), (x1 - 0.7, top + 0.4, ZC + 2.0), 0.3, 'steel', MID_GREY, n=14)
    rail(k, [(x0 + 0.38, top, ZC + GZ - 0.25), (x0 + 0.38, top, ZC - GZ + 0.25), (x1 - 0.38, top, ZC - GZ + 0.25), (x1 - 0.38, top, ZC + GZ - 0.25)],
         h=1.0, post=1.6)
    # reeving: eight falls to the bottom block
    for dx in (-0.42, -0.14, 0.14, 0.42):
        for dz in (-0.16, 0.16):
            k.cyl((TROLLEY_X + dx, HOOK_Y + 1.2, ZC - 0.7 + dz), (TROLLEY_X + dx, top + 0.3, ZC - 0.7 + dz), 0.02, 'metal', tint(BARE, 0.6), n=6, caps=(False, False))
    block(k, TROLLEY_X, HOOK_Y, ZC - 0.7)


def block(k, x, y, z):
    """Bottom block with a ramshorn hook."""
    k.cbox((x - 0.72, y + 0.25, z - 0.3), (x + 0.72, y + 1.45, z + 0.3), 'hazard', YELLOW, 0.06)
    for dz in (-0.34, 0.34):
        k.cyl((x, y + 0.9, z + dz - 0.03), (x, y + 0.9, z + dz + 0.03), 0.6, 'steel', GRAPHITE, n=20)
    k.cyl((x, y + 0.9, z - 0.42), (x, y + 0.9, z + 0.42), 0.14, 'metal', BARE, n=12)
    k.cbox((x - 0.3, y - 0.1, z - 0.22), (x + 0.3, y + 0.25, z + 0.22), 'steel', GRAPHITE, 0.04)
    k.cyl((x, y - 0.35, z), (x, y - 0.1, z), 0.16, 'metal', BARE, n=12)
    for s in (-1, 1):
        pts = [(x, y - 0.35, z), (x + s * 0.05, y - 0.75, z), (x + s * 0.3, y - 1.05, z), (x + s * 0.62, y - 1.0, z),
               (x + s * 0.74, y - 0.72, z), (x + s * 0.66, y - 0.5, z)]
        k.tube(pts, 0.11, 'steel', tint(GRAPHITE, 1.2), n=8, bend=0.2, steps=4)
    with facing(k, (x, y + 0.72, z + 0.304), (0, 0, 1)):
        k.text('50 t', 0.3, 'paint', BLACK, 'latin')


def cab(k):
    """Driver's cab slung under the bridge at the +X end."""
    x0, x1, z0, z1 = 49.6, 52.8, ZC - 1.5, ZC + 1.5
    y0, y1 = G0 - 3.6, G0 - 0.5
    k.box((x0, y0 - 0.12, z0), (x1, y0, z1), 'steel', GRAPHITE)
    k.box((x0 - 0.15, y1, z0 - 0.15), (x1 + 0.15, y1 + 0.12, z1 + 0.15), 'steel', ORANGE)
    for x in (x0, x1):
        for z in (z0, z1):
            k.rhs((x, y0, z), (x, y1, z), 0.1, 0.1, 'steel', ORANGE, up=(1, 0, 0))
            k.rhs((x, y1 + 0.12, z), (x, G0, z + (0.9 if z < ZC else -0.9) * 0.0), 0.1, 0.1, 'steel', GRAPHITE, up=(1, 0, 0))
    # dado panels and glazing on three sides, solid back
    for a, b, n in (((x0, z1), (x1, z1), (0, 0, 1)), ((x0, z0), (x1, z0), (0, 0, -1)), ((x0, z0), (x0, z1), (-1, 0, 0)), ((x1, z0), (x1, z1), (1, 0, 0))):
        lo = [(a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y0 + 0.9, b[1]), (a[0], y0 + 0.9, a[1])]
        k.face(lo, n, 'steel', ORANGE)
        hi = [(a[0], y0 + 0.9, a[1]), (b[0], y0 + 0.9, b[1]), (b[0], y1, b[1]), (a[0], y1, a[1])]
        if n == (1, 0, 0):
            k.face(hi, n, 'steel', ORANGE)
        else:
            k.face(hi, n, 'glass', (0.6, 0.75, 0.8))
            k.face(hi, tuple(-c for c in n), 'void', (0.03, 0.035, 0.04))
    k.face([(x0, y0 + 0.002, z0), (x1, y0 + 0.002, z0), (x1, y0 + 0.002, z1), (x0, y0 + 0.002, z1)], (0, 1, 0), 'panel', (0.04, 0.04, 0.045))
    k.cbox((x0 + 0.5, y0, ZC - 0.35), (x0 + 1.2, y0 + 1.0, ZC + 0.35), 'steel', (0.05, 0.05, 0.055), 0.04)
    k.box((x0 + 0.25, y0 + 1.0, ZC - 0.5), (x0 + 0.45, y0 + 1.3, ZC + 0.5), 'screen', (0.3, 0.7, 0.9), only=['+x'])
    k.light('point', (x0 + 1.0, y0 + 2.2, ZC), (0, -1, 0), (1.0, 0.85, 0.65), 250.0, size=0.15)
    # access from the gangway
    k.box((x1 - 1.0, G0 - 0.5, z0 - 1.6), (x1, G0 - 0.46, z0), 'tread', tint(GALV, 0.6))
    rail(k, [(x1 - 1.0, G0 - 0.46, z0), (x1 - 1.0, G0 - 0.46, z0 - 1.56), (x1, G0 - 0.46, z0 - 1.56)], post=1.2)


def work_lights(k):
    for x in (-24.0, -8.0, 8.0, 24.0, 40.0):
        for z, d in ((ZC - GZ, -1), (ZC + GZ, 1)):
            c = (x, G0 - 0.25, z + d * 0.1)
            k.cbox((x - 0.35, G0 - 0.33, z - 0.2), (x + 0.35, G0 - 0.04, z + 0.2), 'steel', GRAPHITE, 0.03)
            k.box((x - 0.3, G0 - 0.336, z - 0.16), (x + 0.3, G0 - 0.33, z + 0.16), 'lamp', tint(COOL, 0.75), only=['-y'])
            k.light('spot', (x, G0 - 0.4, z), (0, -1, d * 0.2), COOL, CRANE_W, size=0.25, spread=math.radians(100), blend=0.7)


CRANE_W = 16000.0


def build(k):
    for z in (ZC - GZ, ZC + GZ):
        girder(k, z)
    for s in (-1, 1):
        truck(k, s)
        # end ties between the girders
        k.box((s * (SPAN - 1.2), G0 + 0.2, ZC - GZ + GW / 2), (s * (SPAN - 0.4), G1 - 0.2, ZC + GZ - GW / 2), 'steel', ORANGE)
    walkway(k)
    trolley(k)
    cab(k)
    work_lights(k)
    with facing(k, (0, 0, ZC + GZ + GW / 2 + 0.004), (0, 0, 1)):
        with k.at(14.0, G0 + 0.42, 0):
            k.text('QD-04   50 t / 10 t', 0.95, 'paint', WHITE, 'latin', spacing=1.06)
        with k.at(-8.0, G0 + 0.42, 0):
            k.text('镇海重工', 0.9, 'paint', WHITE, 'cjk', spacing=1.1)
    with facing(k, (0, 0, ZC - GZ - GW / 2 - 0.004), (0, 0, -1)):
        with k.at(0.0, G0 + 0.42, 0):
            k.text('QD-04   SWL 50 t', 0.95, 'paint', WHITE, 'latin', spacing=1.06)
