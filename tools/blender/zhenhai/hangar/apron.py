"""Deck furniture: turntable pad, markings, trenches, drains, ground gear."""
import math

import numpy as np

from kit import (AMBER, BARE, BLACK, BLUE, COOL, COPPER, DECK, GALV, GRAPHITE, GREEN, MID_GREY, ORANGE, OXIDE,
                 PALE_GREY, RED, RUBBER, SCREEN, SHIP_GREY, TAN, WHITE, YELLOW, tint, blend)
from plan import *
from shell import facing
from parts import rail, stair, deck_plate, pipe, crate, pallet, drum, bottle, bollard, cone, cabinet, placard

PX, PZ = PAD
Y = FLOOR
LINE = Y + 0.004


def ring(k, r0, r1, y, fin, col, n=96, a0=0.0, a1=2 * math.pi, cx=PX, cz=PZ, rows=1):
    """Flat annulus sector facing up."""
    m = max(2, int(round(n * (a1 - a0) / (2 * math.pi))))
    pts, faces = [], []
    for j in range(rows + 1):
        r = r0 + (r1 - r0) * j / rows
        for i in range(m + 1):
            t = a0 + (a1 - a0) * i / m
            pts.append((cx + r * math.sin(t), y, cz + r * math.cos(t)))
    for j in range(rows):
        for i in range(m):
            a = j * (m + 1) + i
            faces.append((a, a + m + 1, a + m + 2, a + 1))
    k.mesh(pts, faces, fin, col)


def floor_text(k, body, x, z, size, col=WHITE, font='latin', toward=(0, 0, -1), spacing=1.0, lift=0.004):
    """Lettering on the deck whose cap height points along `toward`."""
    t = np.asarray(toward, float)
    right = np.cross(t, (0, 1, 0))
    with k.frame((x, Y + lift, z), right, t):
        with k.at(0, -size * 0.36, 0):
            k.text(body, size, 'paint', col, font, spacing=spacing)


def bar(k, x0, z0, x1, z1, col=WHITE, y=LINE):
    k.box((x0, Y, z0), (x1, y, z1), 'paint', col, only=['+y'])


def dashes(k, x, z0, z1, w, dash, gap, col):
    z = z0
    while z - dash > z1:
        bar(k, x - w / 2, z - dash, x + w / 2, z, col)
        z -= dash + gap


def pad(k):
    """Turntable: plated disc in a steel curb ring, with alignment marks."""
    top = Y + 0.014
    edges = [0.0, 3.2, 6.4, 9.8, 13.2, 16.6, 20.0, 23.2, PAD_R - 0.4]
    for j, (r0, r1) in enumerate(zip(edges[:-1], edges[1:])):
        n = 12 if j < 2 else 24 if j < 5 else 48
        for i in range(n):
            a0, a1 = i * 2 * math.pi / n, (i + 1) * 2 * math.pi / n
            c = tint(DECK, 1.32 + (k.rng.random() - 0.5) * 0.2)
            ring(k, r0, r1, top, 'floor', c, n=96, a0=a0, a1=a1)
    # curb ring, gap and bolts
    ring(k, PAD_R - 0.4, PAD_R - 0.06, top + 0.004, 'metal', tint(BARE, 0.55))
    ring(k, PAD_R - 0.06, PAD_R + 0.06, Y + 0.002, 'void', BLACK)
    ring(k, PAD_R + 0.06, PAD_R + 0.4, Y + 0.008, 'metal', tint(BARE, 0.5))
    for i in range(72):
        t = i * 2 * math.pi / 72
        for r in (PAD_R - 0.23, PAD_R + 0.23):
            p = (PX + r * math.sin(t), top if r < PAD_R else Y + 0.008, PZ + r * math.cos(t))
            k.cyl(p, (p[0], p[1] + 0.012, p[2]), 0.03, 'metal', tint(BARE, 0.8), n=6, caps=(False, True))
    # warning annulus on the fixed deck
    ring(k, PAD_R + 0.75, PAD_R + 1.55, LINE, 'hazard', ORANGE, n=144)
    ring(k, PAD_R + 1.55, PAD_R + 1.67, LINE, 'paint', WHITE, n=144)
    # Flush registration lamps in the stationary bearing rim.
    for i in range(24):
        t = i * math.pi / 12
        ring(k, 26.43, 26.73, Y + .008, 'rubber', BLACK, n=240, a0=t-.115, a1=t+.115)
        ring(k, 26.5, 26.66, Y + .012, 'screen', AMBER if i % 6 == 0 else SCREEN, n=240, a0=t-.087, a1=t+.087)
        with k.at(PX, top, PZ, ry=t):
            k.box((-.022, 0, 10.1), (.022, .003, 21.3), 'rubber', BLACK, only=['+y'])
            for x in (-.22, .22):
                k.cyl((x, 0, 20.95), (x, .006, 20.95), .064, 'metal', BARE, n=8, caps=(False, True))
    # marks on the table
    m = top + 0.003
    ring(k, 21.4, 21.9, m, 'paint', WHITE, n=144)
    ring(k, 9.7, 10.05, m, 'paint', tint(ORANGE, 0.95), n=96)
    ring(k, 1.6, 1.85, m, 'paint', WHITE, n=48)
    for i in range(72):
        t = i * 2 * math.pi / 72
        long = i % 6 == 0
        ring(k, 23.0 if long else 23.7, 24.5, m, 'paint', WHITE, n=1440, a0=t - (0.0035 if long else 0.002), a1=t + (0.0035 if long else 0.002))
    for i in range(4):
        t = i * math.pi / 2
        with k.frame((PX, m, PZ), (math.cos(t), 0, -math.sin(t)), (-math.sin(t), 0, -math.cos(t))):
            # arms of the centre cross, pointing along local +Y
            k.box((-0.15, 2.4, 0), (0.15, 9.0, 0.0), 'paint', WHITE, only=['+z'])
            k.box((-0.15, 10.8, 0), (0.15, 20.6, 0.0), 'paint', WHITE, only=['+z'])
    # nose arrow toward the door
    k.face([(PX - 1.7, m, PZ + 14.2), (PX + 1.7, m, PZ + 14.2), (PX, m, PZ + 18.6)], (0, 1, 0), 'paint', tint(ORANGE, 0.95))
    floor_text(k, 'D04', PX, PZ - 15.0, 3.2, WHITE, toward=(0, 0, 1), lift=m-Y)
    floor_text(k, 'MAX 120 t', PX + 14.5, PZ + 0.2, 0.8, WHITE, toward=(-1, 0, 0), lift=m-Y)
    floor_text(k, '回转台  TURNTABLE', PX - 14.5, PZ, 0.8, WHITE, font='cjk', toward=(1, 0, 0), lift=m-Y)
    for i in range(4):
        t = i * math.pi / 2
        floor_text(k, '%03d' % (i * 90), PX + 22.4 * math.sin(t), PZ + 22.4 * math.cos(t), 0.7, WHITE,
                   toward=(-math.sin(t), 0, -math.cos(t)), lift=0.018)


def markings(k):
    pad_n, pad_s = PZ + PAD_R + 1.9, PZ - PAD_R - 1.9
    for s in (-1, 1):
        x = s * 1.82
        for z in np.arange(-192, -132, 4):
            k.box((x-.16, Y, z), (x+.16, Y+.007, z+3.86), 'rubber', BLACK, only=['+y'])
            k.box((x-.052, Y+.007, z+.25), (x+.052, Y+.016, z+3.55), 'screen', SCREEN, only=['+y'])
        for z in np.arange(-72, -21, 6):
            k.box((s*28.5-.17, Y, z), (s*28.5+.17, Y+.014, z+2.6), 'screen', AMBER, only=['+y'])
    for z in (-187, -166, -145, -135):
        for s in (-1, 1):
            k.face([(0, LINE, z), (s*1.1, LINE, z-.72), (s*1.1, LINE, z-.33), (0, LINE, z+.39)],
                   (0, 1, 0), 'paint', WHITE)
    floor_text(k, '登船  /  BOARDING', 0, -180, .42, WHITE, 'cjk', toward=(0, 0, 1))
    # corridor edges and the lead-in line
    for s in (-1, 1):
        for z0, z1 in ((-10.5, pad_n + 4.0), (pad_s - 4.0, -192.0)):
            bar(k, s * LANE - 0.11, z1, s * LANE + 0.11, z0, YELLOW)
            bar(k, s * (LANE + 0.42) - 0.05, z1, s * (LANE + 0.42) + 0.05, z0, YELLOW)
        dashes(k, s * 43.0, -12.0, -200.0, 0.14, 3.0, 4.5, tint(WHITE, 0.9))
        # pedestrian way along the walls
        for x in (53.2, 56.6):
            bar(k, s * x - 0.06, -205.0, s * x + 0.06, -12.0, tint(GREEN, 1.6))
        for z in np.arange(-20.0, -200.0, -15.0):
            floor_text(k, '↑', s * 54.9, z - 7.5, 1.2, tint(GREEN, 1.6), font='cjk', toward=(0, 0, 1 if s > 0 else -1))
    dashes(k, 0.0, -22.0, -35.0, 0.3, 4.0, 3.0, WHITE)
    dashes(k, 0.0, -64.0, pad_n + 1.0, 0.3, 4.0, 3.0, WHITE)
    # threshold keys and stop bar behind the door
    for i in range(-11, 12):
        if i == 0:
            continue
        x = i * 2.4 - (1.2 if i > 0 else -1.2)
        bar(k, x - 0.6, -18.5, x + 0.6, -12.5, WHITE)
    bar(k, -LANE, -21.0, LANE, -20.2, WHITE)
    floor_text(k, 'D04', 0.0, -45.0, 15.0, WHITE)
    floor_text(k, '镇海船坞  ·  泊位 D04', 0.0, -57.5, 1.9, WHITE, font='cjk', spacing=1.1)
    floor_text(k, 'BERTH D04   ZHENHAI DOCKYARD', 0.0, -60.6, 1.25, tint(WHITE, 0.9), spacing=1.1)
    floor_text(k, '← 备件库 E', 43.0, -66.0, 1.1, YELLOW, font='cjk', toward=(-1, 0, 0))
    floor_text(k, '燃料站 W →', -43.0, -66.0, 1.1, YELLOW, font='cjk', toward=(1, 0, 0))
    # keep-clear boxes
    for s in (-1, 1):
        x0, x1 = (56.9, 61.0) if s > 0 else (-61.0, -56.9)
        k.box((x0, Y, -57.5), (x1, LINE, -45.5), 'hazard', YELLOW, only=['+y'])
    floor_text(k, '保持通道畅通  KEEP CLEAR', 0.0, BACK + 5.6, 1.1, YELLOW, font='cjk', toward=(0, 0, 1))
    k.box((-15.5, Y, BACK + 2.9), (15.5, LINE, BACK + 4.3), 'hazard', YELLOW, only=['+y'])
    # stand numbers for the service positions around the table
    for label, x, z in (('S1', 36.0, -84.0), ('S2', 36.0, -124.0), ('S3', -36.0, -124.0), ('S4', -36.0, -84.0)):
        floor_text(k, label, x, z, 1.6, tint(WHITE, 0.9))
        for a, b in (((x - 3.5, z - 3.2), (x + 3.5, z - 3.1)), ((x - 3.5, z + 3.1), (x + 3.5, z + 3.2)),
                     ((x - 3.5, z - 3.2), (x - 3.4, z + 3.2)), ((x + 3.4, z - 3.2), (x + 3.5, z + 3.2))):
            bar(k, a[0], a[1], b[0], b[1], tint(WHITE, 0.9))


def trenches(k):
    """Service trenches under chequer plate, and the slot drains."""
    def cover(x0, x1, z0, z1, along_z):
        k.box((x0 - 0.06, Y, z0 - 0.06), (x1 + 0.06, Y + 0.005, z1 + 0.06), 'metal', tint(BARE, 0.45), only=['+y'])
        a0, a1 = (z0, z1) if along_z else (x0, x1)
        n = int(round((a1 - a0) / 1.5))
        for i in range(n):
            u0, u1 = a0 + (a1 - a0) * i / n + 0.012, a0 + (a1 - a0) * (i + 1) / n - 0.012
            c = tint(GALV, 0.5 + 0.14 * k.rng.random())
            lo, hi = ((x0, Y, u0), (x1, Y + 0.012, u1)) if along_z else ((u0, Y, z0), (u1, Y + 0.012, z1))
            k.box(lo, hi, 'tread', c, skip=('-y',))
    for s in (-1, 1):
        cover(s * 47.0 - 0.45, s * 47.0 + 0.45, -206.0, -11.0, True)
    cover(-46.5, 46.5, -140.45, -139.55, False)
    cover(-46.5, 46.5, -68.45, -67.55, False)
    cover(-61.0, -47.5, -100.9, -99.6, False)

    def drain(x0, x1, z0, z1):
        k.box((x0, Y, z0), (x1, Y + 0.006, z1), 'grate', tint(GALV, 0.5), only=['+y'])
        k.box((x0 - 0.05, Y, z0 - 0.05), (x1 + 0.05, Y + 0.004, z1 + 0.05), 'metal', tint(BARE, 0.45), only=['+y'])
    drain(-52.0, 52.0, -9.9, -9.5)
    drain(-52.0, 52.0, -197.2, -196.8)
    for s in (-1, 1):
        drain(s * 51.2 - 0.2, s * 51.2 + 0.2, -195.0, -12.0)


def tie_downs(k):
    spots = [(PX + 31.5 * math.sin(t), PZ + 31.5 * math.cos(t)) for t in np.arange(0, 2 * math.pi - 0.01, math.pi / 8)]
    spots += [(x, z) for x in (-24.0, -12.0, 12.0, 24.0) for z in (-30.0, -64.0, -146.0, -172.0)]
    for x, z in spots:
        k.cyl((x, Y, z), (x, Y + 0.003, z), 0.24, 'metal', tint(BARE, 0.4), n=14, caps=(False, True))
        k.cyl((x, Y + 0.003, z), (x, Y + 0.004, z), 0.17, 'void', BLACK, n=12, caps=(False, True))
        t = k.rng.random() * 3.1
        loop = [(x + 0.11 * math.cos(a) * math.cos(t) - 0.07 * math.sin(a) * math.sin(t), Y + 0.016,
                 z + 0.11 * math.cos(a) * math.sin(t) + 0.07 * math.sin(a) * math.cos(t)) for a in np.linspace(0, 2 * math.pi, 11)]
        k.tube(loop, 0.012, 'metal', tint(BARE, 0.9), n=5, caps=(False, False))


def umbilical(k):
    """Service arm at stand S4: slewing mast, knuckle boom and coupling head."""
    with k.frame((-40.0, Y, -96.0), (1, 0, 0), (0, 1, 0)):
        k.cbox((-1.5, 0, -1.5), (1.5, 0.5, 1.5), 'hazard', ORANGE, 0.06)
        k.cbox((-1.1, 0.5, -1.1), (1.1, 0.72, 1.1), 'steel', GRAPHITE, 0.04)
        k.bolts((0, 0.72, 0), (0, 1, 0), [(0.92 * math.cos(t), 0.92 * math.sin(t)) for t in np.arange(0, 6.28, 0.3927)], 0.04, 'metal', BARE)
        k.lathe((0, 0.72, 0), (0, 1, 0), [(0.8, 0.0), (0.8, 0.35), (0.6, 0.5), (0.52, 0.7), (0.52, 4.6), (0.62, 4.7), (0.62, 5.2), (0.0, 5.2)],
                'steel', ORANGE, n=24)
        k.lathe((0, 2.0, 0), (0, 1, 0), [(0.525, 0.0), (0.525, 0.5)], 'hazard', ORANGE, n=24)
        with k.at(0, 3.3, 0.53):
            k.text('UA-4', 0.42, 'paint', WHITE, 'latin')
        shoulder, elbow, wrist = np.array([0.0, 5.6, 0.0]), np.array([3.6, 9.2, 0.0]), np.array([7.0, 5.0, 0.0])
        for s in (-1, 1):
            k.cbox((-0.5, 5.1, s * 0.42 - 0.06), (0.5, 6.2, s * 0.42 + 0.06), 'steel', GRAPHITE, 0.02)
        k.cyl(shoulder - (0, 0, 0.55), shoulder + (0, 0, 0.55), 0.16, 'metal', BARE, n=12)
        k.rhs(shoulder, elbow, 0.56, 0.7, 'steel', ORANGE, up=(0, 0, 1))
        k.cyl(elbow - (0, 0, 0.42), elbow + (0, 0, 0.42), 0.36, 'steel', GRAPHITE, n=16)
        k.rhs(elbow, wrist, 0.44, 0.52, 'steel', ORANGE, up=(0, 0, 1))
        k.cyl(wrist - (0, 0, 0.34), wrist + (0, 0, 0.34), 0.27, 'steel', GRAPHITE, n=14)
        # rams
        k.cyl((0.45, 3.9, 0.0), (1.5, 6.4, 0.0), 0.13, 'steel', GRAPHITE, n=10)
        k.cyl((1.5, 6.4, 0.0), (2.1, 7.75, 0.0), 0.07, 'metal', tint(BARE, 1.3), n=8)
        k.cyl((2.4, 8.5, 0.0), (4.2, 8.0, 0.0), 0.1, 'steel', GRAPHITE, n=10)
        k.cyl((4.2, 8.0, 0.0), (5.0, 7.2, 0.0), 0.055, 'metal', tint(BARE, 1.3), n=8)
        # coupling head, parked short of the corridor edge
        head = wrist + (0.45, -0.9, 0.0)
        k.rhs(wrist, head, 0.3, 0.3, 'steel', GRAPHITE, up=(0, 0, 1))
        k.cbox(head + (-0.45, -0.75, -0.6), head + (0.4, 0.0, 0.6), 'steel', MID_GREY, 0.05)
        for i, (dz, r, col) in enumerate(((-0.36, 0.15, ORANGE), (0.0, 0.2, tint(WHITE, 0.9)), (0.38, 0.12, BLUE))):
            c = head + (0.0, -0.75, dz)
            k.lathe(c, (0, -1, 0), [(r, 0.0), (r, 0.22), (r * 1.25, 0.24), (r * 1.25, 0.32), (r * 0.8, 0.32), (r * 0.8, 0.1), (0.0, 0.1)],
                    'metal', BARE, n=14)
            k.lathe(c + (0, -0.02, 0), (0, -1, 0), [(r + 0.003, 0.0), (r + 0.003, 0.1)], 'steel', col, n=14)
            # hose from the head back along the boom, sagging between clips
            off = np.array([0.0, 0.0, dz * 0.8])
            pts = [head + (-0.2, -0.05, dz), wrist + (-0.3, 0.75, 0) + off * 0.5, (wrist + elbow) / 2 + (0.0, -0.35 + 0.5, 0) + off * 0.4 + (0.25, 0, 0),
                   elbow + (0.35, 0.75, 0) + off * 0.5, elbow + (-0.75, 0.2, 0) + off * 0.5, (elbow + shoulder) / 2 + (-0.5, 0.25, 0) + off * 0.5,
                   shoulder + (-0.75, 0.2, 0) + off * 0.6, np.array([-0.78, 1.4, 0.0]) + off, np.array([-0.9, 0.52, 0.0]) + off]
            k.tube(pts, r * 0.62, 'rubber', tint(RUBBER, 1.0 + i * 0.5), n=8, bend=0.45, steps=5)
        # operator's pedestal
        k.cbox((-0.4, 0.0, 1.9), (0.4, 1.15, 2.3), 'steel', YELLOW, 0.03)
        k.box((-0.3, 0.75, 2.3), (0.3, 1.05, 2.305), 'screen', tint(SCREEN, 0.7), only=['+z'])
        k.block('umbilical arm', (-1.6, -1.6), (1.6, 2.35))
    for x, z in ((-42.4, -93.6), (-42.4, -98.4), (-37.6, -98.4), (-37.6, -93.6)):
        bollard(k, (x, Y, z))


def tug(k):
    """Tow tractor, nose along local +X."""
    for x in (-1.0, 1.05):
        for z in (-0.78, 0.78):
            k.cyl((x, 0.36, z - 0.16), (x, 0.36, z + 0.16), 0.36, 'rubber', RUBBER, n=16)
            k.cyl((x, 0.36, z - 0.17), (x, 0.36, z + 0.17), 0.2, 'metal', tint(BARE, 0.6), n=10)
    k.cbox((-1.7, 0.3, -0.72), (1.75, 0.95, 0.72), 'steel', YELLOW, 0.08)
    k.cbox((0.5, 0.95, -0.7), (1.7, 1.2, 0.7), 'steel', YELLOW, 0.06)
    k.cbox((-1.72, 0.32, -0.8), (-1.55, 0.6, 0.8), 'steel', GRAPHITE, 0.03)
    k.cbox((1.6, 0.32, -0.8), (1.78, 0.6, 0.8), 'steel', GRAPHITE, 0.03)
    k.box((-1.4, 0.95, -0.6), (0.4, 0.99, 0.6), 'rubber', RUBBER, skip=('-y',))
    k.cbox((-1.3, 0.99, -0.5), (-0.75, 1.1, 0.5), 'rubber', tint(RUBBER, 1.6), 0.03)
    k.cbox((-1.42, 1.0, -0.5), (-1.3, 1.6, 0.5), 'rubber', tint(RUBBER, 1.6), 0.03)
    k.tube([(0.3, 0.99, 0.0), (0.05, 1.42, 0.0)], 0.025, 'steel', GRAPHITE, n=6)
    ring_pts = [(0.05 - 0.08 * math.cos(a), 1.42 + 0.17 * math.cos(a), 0.19 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 13)]
    k.tube(ring_pts, 0.02, 'rubber', RUBBER, n=5, caps=(False, False))
    for z in (-0.5, 0.5):
        k.box((1.75, 0.7, z - 0.12), (1.755, 0.86, z + 0.12), 'screen', (0.9, 0.85, 0.7), only=['+x'])
    k.box((-1.2, 0.5, 0.722), (1.2, 0.8, 0.724), 'hazard', YELLOW, only=['+z'])
    k.box((-1.2, 0.5, -0.724), (1.2, 0.8, -0.722), 'hazard', YELLOW, only=['-z'])
    k.cyl((1.1, 1.2, 0.5), (1.1, 1.5, 0.5), 0.02, 'steel', GRAPHITE, n=6)
    k.lathe((1.1, 1.5, 0.5), (0, 1, 0), [(0.06, 0.0), (0.06, 0.09), (0.0, 0.12)], 'lamp', tint(AMBER, 0.4), n=8)
    k.tube([(-1.72, 0.42, 0.0), (-2.5, 0.42, 0.0)], 0.04, 'steel', GRAPHITE, n=6)
    k.block('tug', (-2.5, -0.85), (1.8, 0.85))


def power_cart(k):
    """Ground power unit on a trailer, long axis local X."""
    for x in (-0.85, 0.85):
        for z in (-0.72, 0.72):
            k.cyl((x, 0.26, z - 0.1), (x, 0.26, z + 0.1), 0.26, 'rubber', RUBBER, n=14)
    k.cbox((-1.4, 0.34, -0.68), (1.4, 1.65, 0.68), 'steel', tint(PALE_GREY, 0.9), 0.05)
    k.box((-1.25, 0.34, 0.682), (1.25, 0.56, 0.684), 'hazard', YELLOW, only=['+z'])
    for i in range(9):
        y = 0.75 + i * 0.08
        k.box((-1.2, y, 0.68), (-0.2, y + 0.04, 0.7), 'grate', GRAPHITE, skip=('-z',))
    k.cbox((0.1, 0.9, 0.68), (1.2, 1.5, 0.72), 'steel', GRAPHITE, 0.01)
    k.box((0.18, 1.2, 0.72), (0.7, 1.44, 0.723), 'screen', tint(SCREEN, 0.8), only=['+z'])
    for i, c in enumerate(((0.1, 0.85, 0.25), (0.95, 0.6, 0.05), (0.9, 0.12, 0.05))):
        k.cyl((0.85 + i * 0.12, 1.32, 0.72), (0.85 + i * 0.12, 1.32, 0.735), 0.03, 'screen', c, n=8)
    with k.at(-0.7, 1.2, 0.704):
        k.text('GPU 270V', 0.2, 'paint', BLACK, 'latin')
    k.tube([(1.4, 0.5, 0.0), (2.4, 0.42, 0.0)], 0.035, 'steel', GRAPHITE, n=6)
    # cable: a coil on the hanger and a run out toward the table
    for i in range(5):
        loop = [(-1.43 - i * 0.045, 1.1 + 0.3 * math.cos(a), 0.3 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 15)]
        k.tube(loop, 0.035, 'rubber', tint(ORANGE, 0.75), n=6, caps=(False, False))
    k.tube([(-1.6, 0.82, 0.0), (-1.75, 0.2, 0.1), (-1.9, 0.04, 0.5), (-1.2, 0.04, 2.3), (0.6, 0.04, 3.4), (1.3, 0.04, 5.2), (0.9, 0.04, 6.0)],
           0.035, 'rubber', tint(ORANGE, 0.75), n=6, bend=0.5)
    k.cbox((0.76, 0.0, 5.95), (1.04, 0.14, 6.3), 'steel', GRAPHITE, 0.02)
    k.block('power cart', (-1.7, -0.8), (2.4, 0.8))


def access_stand(k, risers=17):
    """Wheeled access stair with a work platform, climbing along local +X."""
    top = stair(k, (0, 0.0, 0), (1, 0, 0), risers, width=1.0)
    y = top[1]
    x = top[0]
    deck_plate(k, (x, -0.9), (x + 1.8, 0.9), y, thick=0.04)
    rail(k, [(x, y, -0.86), (x + 1.76, y, -0.86), (x + 1.76, y, 0.86), (x, y, 0.86)], post=0.9)
    for px in (x + 0.1, x + 1.7):
        for pz in (-0.82, 0.82):
            k.rhs((px, 0.2, pz), (px, y - 0.22, pz), 0.07, 0.07, 'steel', YELLOW, up=(1, 0, 0))
            k.cyl((px, 0.1, pz - 0.04), (px, 0.1, pz + 0.04), 0.1, 'rubber', RUBBER, n=10)
    for pz in (-0.82, 0.82):
        k.tube([(x + 0.1, 0.35, pz), (x + 1.7, y - 0.3, pz)], 0.02, 'steel', YELLOW, n=6)
        k.rhs((0.2, 0.22, pz), (x + 1.7, 0.22, pz), 0.07, 0.07, 'steel', YELLOW, up=(0, 1, 0))
        k.cyl((0.3, 0.1, pz - 0.04), (0.3, 0.1, pz + 0.04), 0.1, 'rubber', RUBBER, n=10)
    k.block('access stand', (-0.2, -1.0), (x + 1.9, 1.0))


def scissor_lift(k):
    """Lowered scissor platform, long axis local X."""
    k.cbox((-1.25, 0.14, -0.6), (1.25, 0.5, 0.6), 'steel', tint(BLUE, 0.9), 0.03)
    for x in (-0.9, 0.9):
        for z in (-0.62, 0.62):
            k.cyl((x, 0.2, z - 0.07), (x, 0.2, z + 0.07), 0.2, 'rubber', tint(RUBBER, 3.0), n=12)
    for i in range(3):
        y0, y1 = 0.5 + i * 0.22, 0.5 + (i + 1) * 0.22
        for z in (-0.5, 0.5):
            k.rhs((-1.1, y0, z), (1.1, y1, z), 0.06, 0.09, 'steel', tint(BLUE, 0.9), up=(0, 0, 1))
            k.rhs((1.1, y0, z * 0.86), (-1.1, y1, z * 0.86), 0.06, 0.09, 'steel', tint(BLUE, 0.9), up=(0, 0, 1))
    py = 1.2
    k.box((-1.3, py - 0.08, -0.62), (1.3, py, 0.62), 'tread', tint(GALV, 0.6))
    rail(k, [(-1.28, py, -0.6), (1.28, py, -0.6), (1.28, py, 0.6), (-1.28, py, 0.6), (-1.28, py, -0.6)], post=0.9, col=tint(BLUE, 1.2))
    k.cbox((0.95, py + 0.9, -0.2), (1.2, py + 1.15, 0.2), 'steel', GRAPHITE, 0.02)
    k.box((-1.2, 0.2, 0.602), (1.2, 0.44, 0.604), 'hazard', YELLOW, only=['+z'])
    k.block('scissor lift', (-1.35, -0.7), (1.35, 0.7))


def chocks(k, x, z, ang=0.0):
    with k.at(x, Y, z, ry=ang):
        for dz in (-0.25, 0.25):
            k.prism([(-0.22, 0.0), (0.22, 0.0), (0.0, 0.2)], dz - 0.11, dz + 0.11, 'rubber', tint(YELLOW, 0.8))
        k.tube([(0.0, 0.16, -0.14), (0.0, 0.2, 0.0), (0.0, 0.16, 0.14)], 0.012, 'rubber', RUBBER, n=4)


def jack(k, x, z):
    with k.at(x, Y, z):
        for i in range(3):
            t = i * 2.094
            k.rhs((0.42 * math.cos(t), 0.02, 0.42 * math.sin(t)), (0.06 * math.cos(t), 0.7, 0.06 * math.sin(t)), 0.05, 0.05, 'steel', RED, up=(0, 1, 0.01))
            k.cyl((0.42 * math.cos(t), 0, 0.42 * math.sin(t)), (0.42 * math.cos(t), 0.02, 0.42 * math.sin(t)), 0.08, 'steel', GRAPHITE, n=8)
        k.cyl((0, 0.3, 0), (0, 0.82, 0), 0.075, 'steel', RED, n=10)
        k.cyl((0, 0.82, 0), (0, 1.1, 0), 0.04, 'metal', tint(BARE, 1.2), n=8)
        k.cyl((0, 1.1, 0), (0, 1.14, 0), 0.09, 'steel', GRAPHITE, n=10)
        k.post('jack', 0, 0, 0.45)


def bottle_trolley(k):
    k.box((-0.3, 0.06, -0.22), (0.3, 0.1, 0.22), 'steel', GRAPHITE)
    for z in (-0.26, 0.26):
        k.cyl((-0.2, 0.14, z - 0.03), (-0.2, 0.14, z + 0.03), 0.14, 'rubber', RUBBER, n=10)
    for x in (-0.13, 0.14):
        bottle(k, (x, 0.1, 0.0), col=tint(GREEN, 0.7) if x < 0 else GRAPHITE)
    k.tube([(-0.3, 0.1, -0.2), (-0.34, 1.5, -0.2), (-0.34, 1.5, 0.2), (-0.3, 0.1, 0.2)], 0.016, 'steel', GRAPHITE, n=6, bend=0.06)
    k.post('gas trolley', 0, 0, 0.42)


def gear(k):
    with k.at(38.0, Y, -58.0, ry=math.pi / 2 + 0.12):
        tug(k)
    with k.at(-36.0, Y, -121.0, ry=0.2):
        power_cart(k)
    with k.at(38.2, Y, -110.5, ry=math.pi + 0.0):
        access_stand(k)
    with k.at(40.5, Y, -121.0, ry=math.pi):
        access_stand(k, 12)
    with k.at(42.0, Y, -152.0, ry=math.pi / 2 - 0.1):
        scissor_lift(k)
    with k.at(-41.5, Y, -150.5, ry=0.3):
        scissor_lift(k)
    with k.at(-34.2, Y, -86.6, ry=0.5):
        bottle_trolley(k)
    for x, z in ((34.0, -93.0), (35.2, -94.6), (33.6, -96.0)):
        jack(k, x, z)
    for x, z, a in ((33.0, -86.0, 0.3), (33.8, -87.2, 1.4), (-33.4, -112.0, 2.0)):
        chocks(k, x, z, a)
    for z in np.arange(-78.0, -131.0, -13.0):
        for s in (-1, 1):
            cone(k, (s * 31.2, Y, z))
            k.post('cone', s * 31.2, z, 0.2)
    for x, z in ((-31.4, -72.0), (31.4, -72.0), (-31.4, -136.0), (31.4, -136.0), (45.0, -20.5), (-45.0, -20.5)):
        cone(k, (x, Y, z))
        k.post('cone', x, z, 0.2)
    # staged freight by the logistics doors and the lift
    with k.at(0, Y, 0):
        for x, z, sx, sz, n, tone in ((55.0, -36.0, 2.0, 1.5, 2, TAN), (54.6, -38.6, 1.4, 1.4, 3, tint(SHIP_GREY, 1.4)),
                                      (-54.8, -37.0, 2.4, 1.8, 2, tint(TAN, 0.8)), (-55.2, -63.5, 1.6, 1.6, 2, TAN),
                                      (-34.0, -206.5, 2.2, 1.6, 2, TAN), (-37.0, -207.0, 1.6, 1.4, 3, tint(SHIP_GREY, 1.4)),
                                      (36.0, -203.0, 2.4, 1.8, 2, tint(TAN, 0.8)), (55.0, -168.0, 2.0, 1.6, 2, TAN)):
            y = 0.0
            for i in range(n):
                h = 0.7 + 0.5 * k.rng.random()
                s = 1.0 - 0.06 * i
                crate(k, (x - sx * s / 2, y, z - sz * s / 2), (x + sx * s / 2, y + h, z + sz * s / 2), tint(tone, 0.75 + 0.5 * k.rng.random()))
                y += h + 0.035
            k.block('crates', (x - sx / 2 - 0.1, z - sz / 2 - 0.1), (x + sx / 2 + 0.1, z + sz / 2 + 0.1))
        for x, z in ((53.6, -70.2), (54.3, -70.6), (53.8, -71.2), (-53.9, -160.2), (-54.5, -160.9), (-53.7, -161.3)):
            drum(k, (x, 0, z), col=k.rng.choice([BLUE, tint(RED, 0.9), tint(GALV, 0.8)]))
        k.block('drums', (53.2, -71.6), (54.7, -69.8))
        k.block('drums', (-54.9, -161.7), (-53.3, -159.8))
        # tool chest and a portable work light at stand S1
        k.cbox((35.0, 0.0, -80.2), (36.4, 0.9, -79.5), 'steel', RED, 0.02)
        k.block('tool chest', (35.0, -80.2), (36.4, -79.5))
        for x, z, aim in ((33.0, -99.5, (-1, -0.25, -0.2)), (-33.2, -108.0, (1, -0.25, 0.15))):
            for i in range(3):
                t = i * 2.094 + 0.4
                k.tube([(x + 0.55 * math.cos(t), 0.0, z + 0.55 * math.sin(t)), (x, 0.9, z)], 0.018, 'steel', GRAPHITE, n=5)
            k.cyl((x, 0.8, z), (x, 2.3, z), 0.025, 'metal', BARE, n=6)
            a = np.asarray(aim, float)
            a = a / np.linalg.norm(a)
            side = np.cross((0, 1, 0), a)
            with k.frame((x, 2.4, z), side, np.cross(a, side)):
                k.cbox((-0.45, -0.16, -0.08), (0.45, 0.16, 0.0), 'steel', YELLOW, 0.02)
                k.box((-0.4, -0.12, 0.0), (0.4, 0.12, 0.006), 'lamp', tint(COOL, 0.5), only=['+z'])
            k.light('spot', (x + a[0] * 0.1, 2.4 + a[1] * 0.1, z + a[2] * 0.1), aim, COOL, 3200.0, size=0.3, spread=math.radians(110), blend=0.8)
            k.post('work light', x, z, 0.6)


def build(k):
    pad(k)
    markings(k)
    trenches(k)
    tie_downs(k)
    umbilical(k)
    gear(k)
