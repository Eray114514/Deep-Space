"""Side bays: the parts store to +X, the fuel and coolant station to -X."""
import math

import numpy as np

from kit import (AMBER, BARE, BLACK, BLUE, COOL, COPPER, GALV, GRAPHITE, GREEN, MID_GREY, ORANGE, OXIDE, PALE_GREY,
                 RED, RUBBER, SCREEN, SHIP_GREY, SODIUM, TAN, TARP, WHITE, YELLOW, tint, blend)
from plan import *
from shell import facing
from parts import (rail, ladder, stair, deck_plate, cabinet, pipe, valve, crate, pallet, drum, bottle, placard, bollard,
                   cone, tray)

Z0, Z1 = BAY_Z


# ---------------------------------------------------------------- stores

def rack(k, bays, levels=(0.15, 2.3, 4.4, 6.5), depth=1.15, bay=2.8, fill=0.8):
    """Pallet racking in a local frame: length along +X, front toward +Z."""
    h = levels[-1] + 1.7
    for i in range(bays + 1):
        x = i * bay
        for z in (0.04, depth - 0.04):
            k.rhs((x, 0, z), (x, h, z), 0.1, 0.08, 'steel', BLUE, up=(1, 0, 0), caps=(False, True))
            k.cbox((x - 0.09, 0, z - 0.09), (x + 0.09, 0.012, z + 0.09), 'steel', BLUE, 0.004)
        for j, y in enumerate(np.arange(0.3, h - 0.5, 1.1)):
            a, b = (0.06, depth - 0.06) if j % 2 == 0 else (depth - 0.06, 0.06)
            k.tube([(x, y, a), (x, y + 1.1, b)], 0.018, 'steel', BLUE, n=4, caps=(False, False))
        k.box((x - 0.06, 0.012, depth - 0.1), (x + 0.06, 0.4, depth + 0.03), 'hazard', YELLOW, skip=('-y', '-z'))
    for i in range(bays):
        x0, x1 = i * bay + 0.05, (i + 1) * bay - 0.05
        for lv in levels[1:]:
            for z in (0.04, depth - 0.04):
                k.box((x0, lv - 0.13, z - 0.025), (x1, lv, z + 0.025), 'steel', ORANGE)
            for x in np.arange(x0 + 0.35, x1, 0.7):
                k.box((x - 0.04, lv - 0.02, 0.06), (x + 0.04, lv, depth - 0.06), 'metal', GALV, skip=('-y',))
        for lv in levels:
            slots = (x0 + 0.68, x1 - 0.68)
            for x in slots:
                r = k.rng.random()
                if r > fill:
                    continue
                top = pallet(k, x, lv, depth / 2, w=1.15, d=0.95)
                kind = k.rng.random()
                room = 1.75
                if kind < 0.42:
                    hh = 0.6 + k.rng.random() * (room - 0.75)
                    crate(k, (x - 0.52, top, depth / 2 - 0.44), (x + 0.52, top + hh, depth / 2 + 0.44),
                          tint(TAN, 0.75 + 0.5 * k.rng.random()))
                elif kind < 0.62:
                    for dx in (-0.29, 0.29):
                        for dz in (-0.24, 0.24):
                            drum(k, (x + dx, top, depth / 2 + dz), r=0.26, h=0.86,
                                 col=k.rng.choice([BLUE, BLUE, tint(RED, 0.9), tint(GALV, 0.8), tint(GREEN, 0.8)]))
                elif kind < 0.84:
                    tone = k.rng.choice([tint(SHIP_GREY, 1.2), tint(ORANGE, 0.8), tint(GREEN, 0.7), MID_GREY])
                    hh = 0.7 + k.rng.random() * 0.8
                    k.cbox((x - 0.54, top, depth / 2 - 0.42), (x + 0.54, top + hh, depth / 2 + 0.42), 'steel', tone, 0.04)
                    k.box((x - 0.3, top + hh * 0.35, depth / 2 + 0.42), (x + 0.3, top + hh * 0.75, depth / 2 + 0.423), 'paint', WHITE, only=['+z'])
                    for dx in (-0.4, 0.4):
                        k.cbox((x + dx - 0.05, top + hh * 0.4, depth / 2 + 0.42), (x + dx + 0.05, top + hh * 0.6, depth / 2 + 0.46), 'metal', BARE, 0.01)
                else:
                    n = 2 + int(k.rng.random() * 3)
                    for j in range(n):
                        tone = tint(TAN, 0.8 + 0.4 * k.rng.random())
                        k.cbox((x - 0.5 + 0.03 * j, top + j * 0.36, depth / 2 - 0.4), (x + 0.5 - 0.02 * j, top + j * 0.36 + 0.34, depth / 2 + 0.4),
                               'tarp', tone, 0.02)
    k.block('rack', (-0.1, -0.05), (bays * bay + 0.1, depth + 0.1))


def thruster(k, length=5.2, r=1.05, bare=True):
    """Spare vectoring thruster lying along local +X (nozzle at +X)."""
    prof = [(0.0, 0.0), (r * 0.55, 0.0), (r * 0.62, 0.12), (r * 0.9, 0.5), (r, 0.9), (r, length * 0.5),
            (r * 0.92, length * 0.56), (r * 0.6, length * 0.66), (r * 0.52, length * 0.72), (r * 0.72, length * 0.86),
            (r * 0.98, length), (r * 0.9, length), (r * 0.62, length * 0.86), (r * 0.36, length * 0.7), (0.0, length * 0.7)]
    cols = [GRAPHITE, MID_GREY, SHIP_GREY, SHIP_GREY, tint(PALE_GREY, 0.8), SHIP_GREY, tint(BARE, 0.6), tint(BARE, 0.5),
            tint(COPPER, 0.35), tint(COPPER, 0.3), BLACK, tint(BLACK, 2.0), tint(BLACK, 2.0), BLACK]
    k.lathe((0, 0, 0), (1, 0, 0), prof, 'metal' if bare else 'steel', SHIP_GREY, n=28, cols=cols, up=(0, 1, 0))
    # ring frames, actuators and plumbing on the casing
    for x in (0.9, length * 0.26, length * 0.5):
        k.lathe((x - 0.05, 0, 0), (1, 0, 0), [(r, 0.0), (r + 0.07, 0.0), (r + 0.07, 0.1), (r, 0.1)], 'steel', GRAPHITE, n=28, up=(0, 1, 0))
    for i in range(6):
        t = i * math.pi / 3 + 0.3
        c, s = math.cos(t), math.sin(t)
        k.cyl((length * 0.5, (r + 0.09) * c, (r + 0.09) * s), (length * 0.8, r * 0.8 * c, r * 0.8 * s), 0.05, 'metal', BARE, n=8)
        k.cyl((length * 0.38, (r + 0.11) * c, (r + 0.11) * s), (length * 0.5, (r + 0.11) * c, (r + 0.11) * s), 0.085, 'steel', GRAPHITE, n=8)
    for i in range(5):
        t = i * 1.2 + 0.8
        c, s = math.cos(t), math.sin(t)
        k.tube([(0.5, (r * 0.92) * c, (r * 0.92) * s), (1.0, (r + 0.06) * c, (r + 0.06) * s), (length * 0.36, (r + 0.06) * c, (r + 0.06) * s)],
               0.03, 'metal', COPPER if i % 2 else BARE, n=6, bend=0.12)
    k.cbox((1.3, r - 0.05, -0.3), (2.2, r + 0.22, 0.3), 'steel', GRAPHITE, 0.03)
    k.cbox((0.3, -0.25, -r - 0.2), (0.9, 0.25, -r + 0.1), 'steel', tint(ORANGE, 0.8), 0.03)


def engine_stand(k, load=True):
    """Wheeled cradle with a thruster, long axis along local X, centred."""
    L, W = 5.6, 2.3
    for z in (-W / 2, W / 2):
        k.rhs((-L / 2, 0.42, z), (L / 2, 0.42, z), 0.16, 0.2, 'steel', YELLOW, up=(0, 1, 0))
    for x in (-L / 2 + 0.3, 0.0, L / 2 - 0.3):
        k.rhs((x, 0.42, -W / 2), (x, 0.42, W / 2), 0.16, 0.16, 'steel', YELLOW, up=(0, 1, 0))
    for x in (-L / 2 + 0.35, L / 2 - 0.35):
        for z in (-W / 2, W / 2):
            k.cyl((x, 0.17, z - 0.07), (x, 0.17, z + 0.07), 0.17, 'rubber', RUBBER, n=12)
            k.cbox((x - 0.08, 0.17, z - 0.1), (x + 0.08, 0.34, z + 0.1), 'steel', GRAPHITE, 0.01)
    for x in (-1.5, 1.2):
        for s in (-1, 1):
            k.rhs((x, 0.5, s * W / 2), (x, 1.5, s * 0.95), 0.12, 0.12, 'steel', YELLOW, up=(1, 0, 0))
            k.cbox((x - 0.18, 1.42, s * 0.72), (x + 0.18, 1.62, s * 1.05), 'rubber', RUBBER, 0.03)
        k.rhs((x, 1.5, -0.98), (x, 1.5, 0.98), 0.1, 0.1, 'steel', YELLOW, up=(0, 1, 0))
    k.tube([(-L / 2, 0.42, 0), (-L / 2 - 1.1, 0.5, 0)], 0.035, 'steel', GRAPHITE, n=6)
    k.box((-0.6, 0.52, W / 2 + 0.085), (0.6, 0.6, W / 2 + 0.088), 'hazard', YELLOW, only=['+z'])
    if load:
        with k.at(-2.5, 2.45, 0):
            thruster(k)
    k.block('engine stand', (-L / 2 - 0.2, -W / 2 - 0.2), (L / 2 + 0.2, W / 2 + 0.2))


def tarped(k, length=6.0, r=1.2):
    """Thruster under a lashed cover on a transport skid, along local X."""
    for z in (-0.9, 0.9):
        k.rhs((-length / 2 - 0.3, 0.12, z), (length / 2 + 0.3, 0.12, z), 0.2, 0.24, 'steel', GRAPHITE, up=(0, 1, 0))
    for x in (-length / 2 + 0.6, 0.0, length / 2 - 0.6):
        k.box((x - 0.1, 0.24, -1.2), (x + 0.1, 0.4, 1.2), 'steel', GRAPHITE)
    # draped cover: a ring-by-ring profile with sag between the hoops
    n, m = 22, 20
    rows = []
    cy = 0.4 + r
    for i in range(n + 1):
        u = i / n
        x = (u - 0.5) * length
        taper = 1.0 - 0.38 * max(0.0, (u - 0.62) / 0.38) ** 1.4 - 0.5 * max(0.0, (0.1 - u) / 0.1) ** 2
        ring = []
        for j in range(m + 1):
            t = math.pi * (j / m) * 1.24 - math.pi * 0.12        # past the horizontal on both flanks
            rr = r * taper * (1.0 + 0.035 * math.sin(u * 23.0 + j * 1.7) + 0.03 * math.sin(j * 2.9 + u * 7.0))
            if i in (0, n):
                rr *= 0.72
            y = cy + rr * math.sin(t)
            z = rr * math.cos(t) * 1.03
            if t < 0 or t > math.pi:
                # skirt hangs straight down to the skid
                z = (1 if t < 0 else -1) * r * taper * (1.02 + 0.02 * math.sin(u * 31.0))
                y = max(0.42, cy - r * taper * 0.2 - (abs(t if t < 0 else t - math.pi)) * 2.4)
            ring.append((x, y, z))
        rows.append(ring)
    pts = [p for ring in rows for p in ring]
    faces = []
    for i in range(n):
        for j in range(m):
            a = i * (m + 1) + j
            faces.append((a, a + m + 1, a + m + 2, a + 1))
    k.mesh(pts, faces, 'tarp', TARP)
    for ring, toward in ((rows[0], (-1, 0, 0)), (rows[-1], (1, 0, 0))):
        c = np.mean(np.array(ring), axis=0)
        fan_pts = [tuple(c)] + ring
        k.mesh(fan_pts, [(0, j + 2, j + 1) for j in range(m)] if toward[0] > 0 else [(0, j + 1, j + 2) for j in range(m)], 'tarp', tint(TARP, 0.9))
    # lashing straps
    for x in (-length * 0.32, -length * 0.05, length * 0.22):
        i = int(round((x / length + 0.5) * n))
        strap = [(p[0], p[1] + 0.012 if 0 < j < m else p[1], p[2] * 1.012) for j, p in enumerate(rows[i])]
        k.tube(strap, 0.022, 'rubber', tint(ORANGE, 0.85), n=4, caps=(False, False))
        for s in (-1, 1):
            k.cbox((x - 0.06, 0.4, s * 1.22 - 0.05), (x + 0.06, 0.5, s * 1.22 + 0.05), 'metal', BARE, 0.01)
    k.block('covered thruster', (-length / 2 - 0.4, -1.35), (length / 2 + 0.4, 1.35))


def tool_cart(k, col=RED, w=1.1, h=1.05):
    """Roll cabinet facing local +Z."""
    for x in (-w / 2 + 0.1, w / 2 - 0.1):
        for z in (0.08, 0.48):
            k.cyl((x - 0.02, 0.06, z), (x + 0.02, 0.06, z), 0.06, 'rubber', RUBBER, n=8)
    k.cbox((-w / 2, 0.13, 0.0), (w / 2, h, 0.56), 'steel', col, 0.012)
    n = 6
    for i in range(n):
        y0 = 0.17 + i * (h - 0.22) / n
        y1 = y0 + (h - 0.22) / n - 0.015
        k.cbox((-w / 2 + 0.03, y0, 0.56), (w / 2 - 0.03, y1, 0.575), 'steel', tint(col, 0.92), 0.004, skip=('-z',))
        k.box((-w / 2 + 0.08, y1 - 0.03, 0.575), (w / 2 - 0.08, y1 - 0.012, 0.59), 'metal', BARE, skip=('-z',))
    k.box((-w / 2, h, 0.0), (w / 2, h + 0.012, 0.56), 'rubber', RUBBER, skip=('-y',))
    k.tube([(w / 2, h - 0.25, 0.1), (w / 2 + 0.09, h - 0.25, 0.1), (w / 2 + 0.09, h - 0.25, 0.46), (w / 2, h - 0.25, 0.46)], 0.014, 'metal', BARE, n=6)
    k.block('tool cart', (-w / 2, 0.0), (w / 2 + 0.1, 0.6))


def bench(k, w=3.0):
    """Workbench against a wall at local z = 0, with a shadow board and lamp."""
    for x in (-w / 2 + 0.06, w / 2 - 0.06):
        for z in (0.06, 0.74):
            k.rhs((x, 0, z), (x, 0.86, z), 0.06, 0.06, 'steel', SHIP_GREY, up=(1, 0, 0))
    k.box((-w / 2, 0.86, 0.0), (w / 2, 0.92, 0.8), 'steel', tint(TAN, 0.6))
    k.box((-w / 2 + 0.06, 0.18, 0.04), (w / 2 - 0.06, 0.21, 0.76), 'steel', SHIP_GREY)
    k.cbox((-w / 2 + 0.1, 0.5, 0.1), (-w / 2 + 0.9, 0.84, 0.76), 'steel', tint(BLUE, 0.9), 0.01)
    for y in (0.56, 0.68, 0.78):
        k.box((-w / 2 + 0.2, y, 0.76), (-w / 2 + 0.8, y + 0.015, 0.775), 'metal', BARE, skip=('-z',))
    # shadow board
    k.box((-w / 2, 0.92, 0.0), (w / 2, 2.0, 0.03), 'steel', tint(SHIP_GREY, 0.8), skip=('-z',))
    for i in range(int(w / 0.22)):
        x = -w / 2 + 0.15 + i * 0.22
        hh = 0.18 + 0.3 * k.rng.random()
        y = 1.75 - k.rng.random() * 0.1
        k.box((x - 0.016, y - hh, 0.03), (x + 0.016, y, 0.05), 'metal', BARE, skip=('-z',))
        k.box((x - 0.035, y - 0.05, 0.03), (x + 0.035, y, 0.055), 'metal', tint(BARE, 0.8), skip=('-z',))
    # vice, parts trays, task light
    k.cbox((w / 2 - 0.55, 0.92, 0.45), (w / 2 - 0.3, 1.06, 0.78), 'steel', tint(BLUE, 0.7), 0.015)
    k.cbox((w / 2 - 0.5, 1.06, 0.6), (w / 2 - 0.35, 1.16, 0.86), 'metal', BARE, 0.01)
    k.cyl((w / 2 - 0.425, 1.0, 0.78), (w / 2 - 0.425, 1.0, 0.98), 0.012, 'metal', BARE, n=6)
    for i in range(3):
        x = -0.3 + i * 0.36
        k.box((x, 0.92, 0.2), (x + 0.3, 1.02, 0.5), 'steel', k.rng.choice([tint(RED, 0.8), tint(BLUE, 0.9), tint(YELLOW, 0.8)]), skip=('+y', '-y'))
        k.box((x + 0.01, 0.93, 0.21), (x + 0.29, 0.94, 0.49), 'metal', tint(BARE, 0.5), only=['+y'])
    k.box((-w / 2 + 0.2, 2.02, 0.04), (w / 2 - 0.2, 2.07, 0.24), 'steel', GRAPHITE)
    k.box((-w / 2 + 0.25, 2.015, 0.06), (w / 2 - 0.25, 2.02, 0.22), 'lamp', tint(COOL, 0.12), only=['-y'])
    k.light('area', (0, 1.98, 0.14), (0, -1, 0.25), COOL, 55.0, size=w - 0.5, size_y=0.16, spread=math.radians(150))
    k.block('bench', (-w / 2, 0.0), (w / 2, 0.85))


def bottle_rack(k, n=6):
    """Gas cylinders chained in a wall rack at local z = 0."""
    w = n * 0.27 + 0.1
    k.box((-w / 2, 0.0, 0.0), (w / 2, 0.06, 0.36), 'steel', GRAPHITE, skip=('-y',))
    for x in (-w / 2, w / 2):
        k.rhs((x, 0, 0.03), (x, 1.2, 0.03), 0.05, 0.05, 'steel', YELLOW, up=(1, 0, 0))
        k.rhs((x, 1.0, 0.03), (x, 1.0, 0.36), 0.04, 0.04, 'steel', YELLOW, up=(0, 1, 0))
    for i in range(n):
        x = -w / 2 + 0.185 + i * 0.27
        col, band = k.rng.choice([(GRAPHITE, WHITE), (tint(GREEN, 0.7), WHITE), (tint(BLUE, 0.8), tint(BLUE, 0.8)), (tint(OXIDE, 1.2), YELLOW)])
        bottle(k, (x, 0.06, 0.18), col=col, band=band)
    k.tube([(-w / 2, 1.0, 0.34), (w / 2, 1.0, 0.34)], 0.008, 'metal', BARE, n=4)
    k.block('gas rack', (-w / 2, 0.0), (w / 2, 0.4))


def stack(k, x, z, sx, sz, n, tone=TAN):
    y = 0.0
    for i in range(n):
        h = 0.7 + 0.5 * k.rng.random()
        s = 1.0 - 0.07 * i
        dx, dz = (k.rng.random() - 0.5) * 0.12, (k.rng.random() - 0.5) * 0.12
        crate(k, (x - sx * s / 2 + dx, y, z - sz * s / 2 + dz), (x + sx * s / 2 + dx, y + h, z + sz * s / 2 + dz),
              tint(tone, 0.75 + 0.5 * k.rng.random()))
        y += h + 0.035
    k.block('crates', (x - sx / 2 - 0.1, z - sz / 2 - 0.1), (x + sx / 2 + 0.1, z + sz / 2 + 0.1))


def zone(k, x0, x1, z0, z1, col=YELLOW, w=0.1, y=0.004):
    """Painted outline on the bay floor."""
    for lo, hi in (((x0, z0), (x1, z0 + w)), ((x0, z1 - w), (x1, z1)), ((x0, z0), (x0 + w, z1)), ((x1 - w, z0), (x1, z1))):
        k.box((lo[0], 0, lo[1]), (hi[0], y, hi[1]), 'paint', col, only=['+y'])


def store(k):
    """Parts store in the +X bay."""
    with k.at(0, FLOOR, 0):
        # racking against the back wall and a free-standing island
        with facing(k, (BAY_X - 0.1, 0, Z0 + 2.0), (-1, 0, 0)):
            rack(k, 16)
        with facing(k, (79.6, 0, Z0 + 2.0), (-1, 0, 0)):
            rack(k, 9, fill=0.75)
        with facing(k, (77.2, 0, Z0 + 2.0 + 9 * 2.8), (1, 0, 0)):
            rack(k, 9, fill=0.7)
        zone(k, 75.3, 81.5, Z0 + 1.2, Z0 + 28.2)
        # engine shop at the forward end
        for z, ang in ((-70.0, 0.0), (-82.5, 0.06)):
            with k.at(73.5, 0, z, ry=ang):
                engine_stand(k)
        with k.at(82.5, 0, -94.0, ry=math.pi / 2):
            engine_stand(k, load=False)
        zone(k, 68.0, 79.5, -88.5, -64.0, tint(WHITE, 0.9))
        with k.at(70.0, 0, -111.0, ry=math.pi / 2 + 0.05):
            tarped(k)
        with k.at(77.0, 0, -110.0, ry=math.pi / 2 - 0.04):
            tarped(k, 5.2, 1.05)
        # benches on the forward end wall
        for x in (67.0, 70.6, 76.2, 79.8):
            with facing(k, (x, 0, Z1 - 0.12), (0, 0, -1)):
                bench(k, 3.2)
        with facing(k, (84.5, 0, Z1 - 0.12), (0, 0, -1)):
            cabinet(k, 1.6, 2.2, 0.6, tone=tint(SHIP_GREY, 1.1), doors=2, lamps=False)
            with k.at(1.8, 0, 0):
                cabinet(k, 1.6, 2.2, 0.6, tone=tint(SHIP_GREY, 1.1), doors=2, lamps=False)
            k.block('lockers', (-0.9, 0.0), (2.7, 0.65))
        for x, z, ang, col in ((69.2, -74.5, 2.6, RED), (77.5, -76.0, -1.9, tint(BLUE, 0.9)), (70.0, -86.5, 1.3, RED), (66.5, -104.0, 0.3, tint(GALV, 0.8))):
            with k.at(x, 0, z, ry=ang):
                tool_cart(k, col)
        with facing(k, (64.5, 0, Z0 + 0.12), (0, 0, 1)):
            bottle_rack(k, 7)
        with facing(k, (68.4, 0, Z0 + 0.12), (0, 0, 1)):
            bottle_rack(k, 5)
        # staged freight near the bay mouth
        stack(k, 65.5, -127.0, 2.2, 1.6, 3)
        stack(k, 65.8, -130.4, 1.8, 1.8, 2, tint(SHIP_GREY, 1.4))
        stack(k, 68.5, -128.2, 1.4, 1.2, 2)
        stack(k, 66.0, -138.0, 2.6, 2.0, 2, tint(TAN, 0.8))
        stack(k, 70.6, -141.5, 1.6, 1.6, 3)
        for x, z in ((64.6, -96.5), (65.3, -96.9), (64.8, -97.5), (65.6, -97.7)):
            drum(k, (x, 0, z), col=k.rng.choice([BLUE, tint(RED, 0.9), tint(GALV, 0.8)]))
        k.block('drums', (64.2, -98.1), (66.0, -96.1))
        with facing(k, (BAY_X - 0.16, 9.2, -79.0), (-1, 0, 0)):
            k.text('E-2  发动机工段  ·  ENGINE SHOP', 1.0, 'paint', WHITE, 'cjk', spacing=1.06)
        with facing(k, (BAY_X - 0.16, 9.2, -124.0), (-1, 0, 0)):
            k.text('E-1  备件库  ·  PARTS STORE', 1.0, 'paint', WHITE, 'cjk', spacing=1.06)
        # monorail hoist over the engine shop
        yb = BAY_TOP - FLOOR - 1.25
        k.ibeam((73.5, yb, -98.0), (73.5, yb, Z1 - 1.0), 0.4, 0.2, 'steel', YELLOW)
        for z in np.arange(-96.5, Z1, 7.5):
            k.rhs((73.5, yb + 0.2, z), (73.5, yb + 0.9, z), 0.1, 0.1, 'steel', SHIP_GREY, up=(1, 0, 0))
        k.cbox((73.2, yb - 0.75, -77.0), (73.8, yb - 0.2, -75.8), 'steel', ORANGE, 0.04)
        for dx in (-0.06, 0.06):
            k.cyl((73.5 + dx, yb - 2.6, -76.4), (73.5 + dx, yb - 0.75, -76.4), 0.012, 'metal', BARE, n=5, caps=(False, False))
        k.cbox((73.34, yb - 2.95, -76.52), (73.66, yb - 2.6, -76.28), 'hazard', YELLOW, 0.03)
        k.tube([(73.5, yb - 2.95, -76.4), (73.5, yb - 3.2, -76.4), (73.62, yb - 3.3, -76.4), (73.56, yb - 3.42, -76.4)], 0.03, 'steel', GRAPHITE, n=6, bend=0.05)


# ---------------------------------------------------------------- fuel

def htank(k, length, r, col, band, label, code):
    """Horizontal vessel on saddles, axis along local X, standing on y = 0."""
    cy = r + 0.9
    prof = [(0.0, 0.0), (r * 0.5, 0.08), (r * 0.82, 0.3), (r * 0.97, 0.62), (r, 1.0), (r, length - 1.0), (r * 0.97, length - 0.62),
            (r * 0.82, length - 0.3), (r * 0.5, length - 0.08), (0.0, length)]
    k.lathe((-length / 2, cy, 0), (1, 0, 0), prof, 'steel', col, n=32, up=(0, 1, 0))
    for x in (-length * 0.2, length * 0.2):
        k.lathe((x - 0.35, cy, 0), (1, 0, 0), [(r + 0.004, 0.0), (r + 0.004, 0.7)], 'steel', band, n=32, up=(0, 1, 0))
    for x in np.arange(-length / 2 + 1.0, length / 2 - 0.9, (length - 2.0) / 5):
        k.lathe((x - 0.03, cy, 0), (1, 0, 0), [(r, 0.0), (r + 0.025, 0.0), (r + 0.025, 0.06), (r, 0.06)], 'steel', tint(col, 0.85), n=32, up=(0, 1, 0))
    for x in (-length * 0.3, length * 0.3):
        # saddle: a web plate on a base, with stiffeners
        k.cbox((x - 0.25, 0, -r * 0.82), (x + 0.25, 0.1, r * 0.82), 'steel', GRAPHITE, 0.01)
        with k.frame((x, 0, 0), (0, 0, 1), (0, 1, 0)):
            k.prism([(-r * 0.78, 0.1), (r * 0.78, 0.1), (r * 0.72, cy - r * 0.68), (r * 0.38, cy - r * 0.91), (0.0, cy - r * 0.985),
                     (-r * 0.38, cy - r * 0.91), (-r * 0.72, cy - r * 0.68)], -0.03, 0.03, 'steel', GRAPHITE)
        for s in (-1, 1):
            k.box((x - 0.2, 0.1, s * r * 0.6 - 0.02), (x + 0.2, cy - r * 0.78, s * r * 0.6 + 0.02), 'steel', GRAPHITE)
    # manway, relief stack, level gauge, fill and draw-off nozzles
    k.cyl((0.0, cy + r - 0.05, 0), (0.0, cy + r + 0.3, 0), 0.42, 'steel', col, n=16)
    k.cyl((0.0, cy + r + 0.3, 0), (0.0, cy + r + 0.36, 0), 0.5, 'steel', GRAPHITE, n=16)
    k.bolts((0.0, cy + r + 0.36, 0), (0, 1, 0), [(0.44 * math.cos(t), 0.44 * math.sin(t)) for t in np.arange(0, 6.28, 0.5236)], 0.025, 'metal', BARE)
    pipe(k, [(length * 0.3, cy + r - 0.05, 0), (length * 0.3, cy + r + 1.6, 0)], 0.07, BARE, 'metal', flanges=0)
    k.cyl((length * 0.3, cy + r + 1.6, 0), (length * 0.3, cy + r + 1.9, 0), 0.12, 'steel', RED, n=10)
    k.cbox((-length * 0.38, cy - 0.5, r + 0.02), (-length * 0.38 + 0.12, cy + 0.9, r + 0.1), 'metal', BARE, 0.01)
    k.box((-length * 0.38 + 0.03, cy - 0.4, r + 0.1), (-length * 0.38 + 0.09, cy + 0.3, r + 0.104), 'screen', (0.1, 0.7, 0.9), only=['+z'])
    with k.at(0, cy + 0.15, r + 0.012):
        k.text(code, r * 0.62, 'paint', BLACK if col[0] > 0.3 else WHITE, 'latin')
    with k.at(0, cy - r * 0.42, r * 0.93 + 0.012, rx=0.36):
        k.text(label, r * 0.17, 'paint', BLACK if col[0] > 0.3 else WHITE, 'cjk', spacing=1.06)
    # hazard diamond
    with k.at(length * 0.36, cy + 0.2, r + 0.008, rz=math.pi / 4):
        k.box((-0.33, -0.33, 0), (0.33, 0.33, 0.004), 'paint', band, only=['+z'])
        k.box((-0.27, -0.27, 0.004), (0.27, 0.27, 0.007), 'paint', WHITE, only=['+z'])
    k.block('tank', (-length / 2, -r), (length / 2, r))
    return cy


def vtank(k, r=1.55, h=7.4, col=PALE_GREY, band=BLUE, code='N2'):
    """Vertical vessel on a skirt at the local origin, front toward +Z."""
    prof = [(r * 0.9, 0.0), (r * 0.9, 0.9), (r, 1.0), (r, h - 0.6), (r * 0.94, h - 0.3), (r * 0.7, h - 0.08), (r * 0.25, h), (0.0, h)]
    cols = [GRAPHITE, GRAPHITE, col, col, col, col, col]
    k.lathe((0, 0, 0), (0, 1, 0), prof, 'steel', col, n=28, cols=cols)
    k.lathe((0, h * 0.62, 0), (0, 1, 0), [(r + 0.004, 0.0), (r + 0.004, 0.55)], 'steel', band, n=28)
    for y in (1.0, h * 0.4, h - 0.6):
        k.lathe((0, y - 0.03, 0), (0, 1, 0), [(r, 0.0), (r + 0.025, 0.0), (r + 0.025, 0.06), (r, 0.06)], 'steel', tint(col, 0.85), n=28)
    k.box((-0.3, 0.1, r * 0.9 - 0.02), (0.3, 0.7, r * 0.9 + 0.012), 'void', BLACK, only=['+z'])
    k.cyl((0, h - 0.02, 0), (0, h + 0.25, 0), 0.3, 'steel', GRAPHITE, n=12)
    pipe(k, [(0.5, h - 0.12, 0), (0.5, h + 0.9, 0)], 0.05, BARE, 'metal', flanges=0)
    with k.at(0, h * 0.44, r + 0.012):
        k.text(code, 0.62, 'paint', BLACK if col[0] > 0.3 else WHITE, 'latin')
    k.cbox((r * 0.55, 1.4, r * 0.8), (r * 0.55 + 0.1, 3.4, r * 0.8 + 0.08), 'metal', BARE, 0.01)
    k.post('tank', 0, 0, r + 0.05)


def pump_skid(k):
    """Motor driven pump on a base frame, shaft along local X."""
    k.cbox((-1.3, 0.0, -0.55), (1.3, 0.16, 0.55), 'steel', GRAPHITE, 0.02)
    k.cyl((-1.1, 0.62, 0), (-0.1, 0.62, 0), 0.36, 'steel', tint(BLUE, 0.9), n=16)
    for x in np.arange(-1.0, -0.2, 0.1):
        k.cyl((x, 0.62, 0), (x + 0.04, 0.62, 0), 0.39, 'steel', tint(BLUE, 0.8), n=16, caps=(False, False))
    k.cyl((-1.22, 0.62, 0), (-1.1, 0.62, 0), 0.3, 'steel', GRAPHITE, n=14)
    k.cbox((-0.8, 0.95, -0.18), (-0.4, 1.12, 0.18), 'steel', GRAPHITE, 0.02)
    k.box((-0.9, 0.16, -0.3), (-0.3, 0.3, 0.3), 'steel', GRAPHITE)
    k.cyl((-0.1, 0.62, 0), (0.25, 0.62, 0), 0.07, 'metal', BARE, n=8)
    k.box((-0.12, 0.3, -0.2), (0.27, 0.86, 0.2), 'grate', YELLOW, skip=('-y',))
    k.lathe((0.25, 0.62, 0), (1, 0, 0), [(0.2, 0.0), (0.42, 0.06), (0.46, 0.25), (0.42, 0.44), (0.2, 0.5), (0.12, 0.72), (0.0, 0.72)], 'steel', MID_GREY, n=16, up=(0, 1, 0))
    k.box((0.3, 0.16, -0.25), (0.75, 0.32, 0.25), 'steel', GRAPHITE)
    pipe(k, [(0.5, 0.62, 0.0), (0.5, 1.75, 0.0)], 0.1, MID_GREY, flanges=0)
    k.cyl((0.5, 1.72, 0), (0.5, 1.78, 0), 0.17, 'steel', GRAPHITE, n=10)
    pipe(k, [(0.97, 0.62, 0.0), (1.6, 0.62, 0.0)], 0.12, MID_GREY, flanges=0)
    k.cyl((1.57, 0.62, 0), (1.63, 0.62, 0), 0.2, 'steel', GRAPHITE, n=10)
    k.cyl((0.5, 1.2, 0.1), (0.5, 1.2, 0.26), 0.012, 'metal', BARE, n=5)
    k.cyl((0.5, 1.2, 0.26), (0.5, 1.2, 0.29), 0.07, 'metal', WHITE, n=10)
    k.block('pump', (-1.3, -0.55), (1.65, 0.55))


def hose_reel(k, col=ORANGE, hose=RUBBER):
    """Powered hose reel on an A-frame, axle along local X, facing +Z."""
    r, w = 0.85, 0.7
    cy = 1.25
    for s in (-1, 1):
        x = s * (w / 2 + 0.1)
        for dz in (-0.62, 0.62):
            k.rhs((x, 0.0, dz), (x, cy, 0.0), 0.08, 0.08, 'steel', GRAPHITE, up=(1, 0, 0))
        k.box((x - 0.06, 0.0, -0.72), (x + 0.06, 0.08, 0.72), 'steel', GRAPHITE)
        k.cyl((x - s * 0.06, cy, 0), (x - s * 0.02, cy, 0), r, 'steel', col, n=28)
        k.cyl((x, cy, 0), (x + s * 0.12, cy, 0), 0.12, 'steel', GRAPHITE, n=10)
    k.cyl((-w / 2, cy, 0), (w / 2, cy, 0), r * 0.42, 'steel', col, n=16, caps=(False, False))
    turns = 7
    for i in range(turns):
        x = -w / 2 + 0.07 + i * (w - 0.14) / (turns - 1)
        ring = [(x, cy + (r * 0.5) * math.sin(t), (r * 0.5) * math.cos(t)) for t in np.linspace(0, 2 * math.pi, 21)]
        k.tube(ring, 0.05, 'rubber', hose, n=6, caps=(False, False))
        ring = [(x, cy + (r * 0.6) * math.sin(t), (r * 0.6) * math.cos(t)) for t in np.linspace(0, 2 * math.pi, 21)]
        k.tube(ring, 0.05, 'rubber', hose, n=6, caps=(False, False))
    k.tube([(0.1, cy - r * 0.6, 0.0), (0.1, cy - 0.9, 0.5), (0.1, 0.3, 0.85), (0.1, 0.16, 1.2)], 0.05, 'rubber', hose, n=6, bend=0.2)
    k.cyl((0.1, 0.16, 1.2), (0.1, 0.16, 1.5), 0.07, 'metal', BARE, n=8)
    k.cbox((w / 2 + 0.18, 0.5, -0.2), (w / 2 + 0.5, 1.0, 0.2), 'steel', GRAPHITE, 0.02)
    k.block('hose reel', (-w / 2 - 0.2, -0.75), (w / 2 + 0.5, 0.9))


def shower(k):
    """Emergency drench shower and eye wash, at local origin, facing +Z."""
    k.cbox((-0.25, 0, -0.25), (0.25, 0.02, 0.25), 'metal', GALV, 0.005)
    k.tube([(0, 0, 0), (0, 2.35, 0), (0, 2.35, 0.55)], 0.03, 'steel', tint(GREEN, 1.4), n=8, bend=0.1)
    k.lathe((0, 2.25, 0.55), (0, 1, 0), [(0.14, 0.0), (0.05, 0.1)], 'steel', tint(YELLOW, 1.0), n=12)
    k.tube([(0, 1.05, 0), (0, 1.05, 0.32)], 0.02, 'steel', tint(GREEN, 1.4), n=6)
    k.lathe((0, 1.0, 0.32), (0, 1, 0), [(0.02, 0.0), (0.16, 0.06), (0.17, 0.1)], 'steel', tint(YELLOW, 1.0), n=12)
    k.tube([(0, 1.9, 0.0), (0.35, 1.9, 0.0), (0.35, 1.45, 0.0)], 0.01, 'metal', BARE, n=5)
    k.poly([(0.27, 1.45, 0.0), (0.43, 1.45, 0.0), (0.35, 1.31, 0.0)], 'steel', tint(YELLOW, 1.0))
    k.poly([(0.27, 1.45, 0.0), (0.35, 1.31, 0.0), (0.43, 1.45, 0.0)], 'steel', tint(YELLOW, 1.0))
    with k.at(0, 2.6, 0.0):
        placard(k, ['紧急冲淋', 'EMERGENCY SHOWER'], 1.1, 0.42, plate=tint(GREEN, 0.9))
    k.post('shower', 0, 0, 0.3)


def fuel(k):
    """Fuel and coolant station in the -X bay."""
    with k.at(0, FLOOR, 0):
        bx0, bx1 = -BAY_X + 0.4, -72.2
        bz0, bz1 = Z0 + 0.6, Z1 - 0.6
        # bund: kerb and a painted floor inside it
        k.quad((bx0, 0.006, bz1), (bx1, 0.006, bz1), (bx1, 0.006, bz0), (bx0, 0.006, bz0), 'floor', tint(OXIDE, 0.42))
        for lo, hi in (((bx1, bz0), (bx1 + 0.22, bz1)), ((bx0, bz0 - 0.22), (bx1 + 0.22, bz0)), ((bx0, bz1), (bx1 + 0.22, bz1 + 0.22))):
            k.box((lo[0], 0, lo[1]), (hi[0], 0.3, hi[1]), 'hazard', YELLOW, skip=('-y',))
        k.block('bund kerb', (bx1, bz0), (bx1 + 0.22, bz1), top=0.3)
        # step-overs
        for z in (-134.0, -96.0, -72.0):
            k.box((bx1 - 0.6, 0.0, z - 0.6), (bx1 + 0.82, 0.34, z + 0.6), 'tread', tint(GALV, 0.6), skip=('-y',))
        # two large horizontal vessels along the back wall
        tanks = ((-135.5, tint(WHITE, 0.95), ORANGE, '氘燃料  ·  DEUTERIUM SLUSH', 'D2-01'),
                 (-113.5, tint(WHITE, 0.95), BLUE, '主回路冷却剂  ·  PRIMARY COOLANT', 'CL-02'))
        for z, col, band, label, code in tanks:
            with facing(k, (-82.4, 0, z), (1, 0, 0)):
                cy = htank(k, 19.0, 2.5, col, band, label, code)
        # vertical vessels
        for i, (code, band, col) in enumerate((('N2', GREEN, PALE_GREY), ('He', tint(TAN, 1.2), PALE_GREY), ('LOX', BLUE, tint(WHITE, 0.95)), ('H2O', BLUE, tint(SHIP_GREY, 1.3)))):
            with facing(k, (-83.2, 0, -96.5 + i * 5.0), (1, 0, 0)):
                vtank(k, col=col, band=band, code=code)
        # access platform across the vertical vessels
        py = 7.75
        deck_plate(k, (-81.4, -98.6), (-80.2, -79.4), py)
        rail(k, [(-80.24, py, -98.6), (-80.24, py, -79.4)])
        rail(k, [(-81.36, py, -79.4), (-80.24, py, -79.4)], kick=False)
        for z in (-98.4, -89.0, -79.6):
            k.rhs((-80.3, 0, z), (-80.3, py - 0.24, z), 0.12, 0.12, 'steel', SHIP_GREY, up=(1, 0, 0))
            k.post('platform leg', -80.3, z, 0.1)
        with facing(k, (-80.8, 0, -98.62), (0, 0, -1)):
            ladder(k, 0.0, 0.0, 0.0, py, cage_from=2.4)
        # pump row and suction header
        for z in (-128.0, -120.0, -106.0, -92.0):
            with k.at(-76.2, 0, z, ry=-math.pi / 2):
                pump_skid(k)
        hy = 6.7
        hx = -74.4
        pipe(k, [(hx, hy, bz0 + 1.0), (hx, hy, bz1 - 1.0)], 0.2, tint(WHITE, 0.9), lag=True, flanges=9.0)
        pipe(k, [(hx - 0.55, hy, bz0 + 1.0), (hx - 0.55, hy, bz1 - 1.0)], 0.14, ORANGE, flanges=9.0)
        pipe(k, [(hx - 1.0, hy, bz0 + 1.0), (hx - 1.0, hy, bz1 - 1.0)], 0.11, BLUE, flanges=9.0)
        pipe(k, [(hx - 1.35, hy, bz0 + 1.0), (hx - 1.35, hy, bz1 - 1.0)], 0.075, BARE, 'metal', flanges=9.0)
        for z in np.arange(bz0 + 2.0, bz1, 6.0):
            for x in (hx + 0.4, hx - 1.7):
                k.rhs((x, 0, z), (x, hy - 0.2, z), 0.12, 0.12, 'steel', SHIP_GREY, up=(1, 0, 0))
                k.cbox((x - 0.15, 0, z - 0.15), (x + 0.15, 0.02, z + 0.15), 'steel', MID_GREY, 0.005)
            k.ibeam((hx - 1.9, hy - 0.3, z), (hx + 0.6, hy - 0.3, z), 0.16, 0.12, 'steel', SHIP_GREY)
        for z in (-128.0, -120.0, -106.0, -92.0):
            pipe(k, [(-76.2, 1.75, z - 0.5), (-76.2, hy, z - 0.5), (hx - 0.55, hy, z - 0.5)], 0.1, MID_GREY, flanges=0)
            valve(k, (-76.2, 2.4, z - 0.5), (0, 1, 0), 0.1, RED, wheel=(1, 0, 0))
        for z, r in ((-135.5, 0.14), (-113.5, 0.2)):
            pipe(k, [(-79.9, 1.3, z + 3.0), (-77.5, 1.3, z + 3.0), (-77.5, hy, z + 3.0), (hx - 0.55, hy, z + 3.0)], r, MID_GREY, flanges=0)
            valve(k, (-78.6, 1.3, z + 3.0), (1, 0, 0), r, RED)
        # header leaves the bay to the wall services and the hall trench
        for dx, r, col in ((0.0, 0.2, tint(WHITE, 0.9)), (-0.55, 0.14, ORANGE), (-1.0, 0.11, BLUE)):
            pipe(k, [(hx + dx, hy, -100.0 + dx), (-63.4, hy, -100.0 + dx), (-63.4, 0.3 + r, -100.0 + dx), (-61.0, 0.3 + r, -100.0 + dx)],
                 r, col, flanges=0, lag=False)
        k.cbox((-61.4, 0, -101.7), (-60.3, 0.8, -99.3), 'steel', GRAPHITE, 0.04)
        k.box((-61.4, 0.8, -101.7), (-60.3, 0.81, -99.3), 'tread', tint(GALV, 0.6), only=['+y'])
        k.block('pipe sump', (-61.4, -101.7), (-60.3, -99.3))
        # hose reels facing the hall
        for i, (z, col, hose) in enumerate(((-66.0, ORANGE, RUBBER), (-69.0, BLUE, RUBBER), (-72.0, tint(WHITE, 0.9), tint(RED, 0.5)))):
            with facing(k, (-65.2, 0, z), (1, 0, 0)):
                hose_reel(k, col, hose)
        # control kiosk
        with facing(k, (-70.5, 0, Z1 - 0.12), (0, 0, -1)):
            for i in range(4):
                with k.at(-2.1 + i * 1.4, 0, 0):
                    cabinet(k, 1.3, 2.1, 0.6, tone=tint(PALE_GREY, 0.9), doors=1)
                    k.box((-0.42, 1.25, 0.62), (0.42, 1.75, 0.625), 'screen', tint(SCREEN, 0.55 + 0.3 * (i % 2)), only=['+z'])
            k.block('fuel control', (-2.8, 0.0), (2.8, 0.65))
            k.light('area', (0.0, 1.6, 0.9), (0, 0, 1), SCREEN, 16.0, size=4.0, size_y=0.5, spread=math.radians(170))
        with k.at(-64.0, 0, Z0 + 1.2):
            shower(k)
        with facing(k, (-67.5, 0, Z0 + 0.12), (0, 0, 1)):
            cabinet(k, 1.0, 1.9, 0.4, tone=tint(RED, 0.9), lamps=False)
            k.block('fire cabinet', (-0.5, 0.0), (0.5, 0.45))
        for x, z in ((-66.2, -141.5), (-66.9, -141.9), (-66.4, -142.5), (-67.3, -142.7), (-68.0, -142.0)):
            drum(k, (x, 0, z), col=k.rng.choice([tint(RED, 0.9), tint(GALV, 0.8), tint(BLUE, 0.9)]))
        k.block('drums', (-68.4, -143.1), (-65.8, -141.1))
        for x, z in ((-71.0, -100.0), (-71.0, -104.5), (-71.0, -84.0), (-71.0, -124.0)):
            bollard(k, (x, 0, z))
            k.post('bollard', x, z, 0.12)
        # vent lines up the back wall
        for z, r in ((-141.0, 0.09), (-119.0, 0.09), (-100.5, 0.06), (-90.5, 0.06)):
            k.tube([(-84.2, 5.9, z), (-87.2, 6.3, z), (-87.2, 11.6, z)], r, 'metal', GALV, n=8, bend=0.3)
        with facing(k, (-BAY_X + 0.16, 9.2, -124.5), (1, 0, 0)):
            k.text('W-1  燃料与冷却剂  ·  FUEL & COOLANT', 1.0, 'paint', WHITE, 'cjk', spacing=1.06)
        with facing(k, (-BAY_X + 0.16, 9.2, -79.5), (1, 0, 0)):
            k.text('W-2  工艺气体  ·  PROCESS GAS', 1.0, 'paint', WHITE, 'cjk', spacing=1.06)
        with facing(k, (-72.0 + 0.24, 1.9, -112.0), (1, 0, 0)):
            placard(k, ['严禁烟火', 'NO OPEN FLAME'], 2.2, 0.9, plate=RED)
        k.rhs((-71.9, 0.3, -113.0), (-71.9, 1.5, -113.0), 0.06, 0.06, 'steel', GRAPHITE, up=(1, 0, 0))
        k.rhs((-71.9, 0.3, -111.0), (-71.9, 1.5, -111.0), 0.06, 0.06, 'steel', GRAPHITE, up=(1, 0, 0))


def build(k):
    store(k)
    fuel(k)
