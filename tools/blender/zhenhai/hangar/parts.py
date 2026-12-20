"""Reusable fittings: rails, ladders, stairs, doors, cabinets, pipework, stores."""
import math

import numpy as np

from kit import (AMBER, BARE, BEACON, BLACK, BLUE, COOL, COPPER, GALV, GRAPHITE, GREEN, MID_GREY, ORANGE, OXIDE,
                 PALE_GREY, RED, RUBBER, SHIP_GREY, SODIUM, TAN, TARP, WHITE, YELLOW, SCREEN, tint, blend, unit)
from plan import RISE, GOING, FLOOR

UP = np.array([0.0, 1.0, 0.0])


def rail(k, pts, h=1.1, post=1.5, kick=True, col=YELLOW, mid=True):
    """Tubular guard rail along a polyline at deck level."""
    pts = [np.asarray(p, float) for p in pts]
    k.tube([p + UP * h for p in pts], 0.024, 'steel', col, n=8)
    if mid:
        k.tube([p + UP * h * 0.52 for p in pts], 0.019, 'steel', col, n=6)
    for a, b in zip(pts[:-1], pts[1:]):
        length = float(np.linalg.norm(b - a))
        n = max(1, int(round(length / post)))
        for i in range(n + 1):
            p = a + (b - a) * i / n
            k.cyl(p, p + UP * h, 0.021, 'steel', col, n=6, caps=(False, False))
        d = (b - a) / max(1e-6, length)
        if kick and abs(d[1]) < 0.05:
            side = np.cross(UP, d) * 0.004
            k.quad(a + side, b + side, b + side + UP * 0.1, a + side + UP * 0.1, 'steel', GRAPHITE)
            k.quad(b - side, a - side, a - side + UP * 0.1, b - side + UP * 0.1, 'steel', GRAPHITE)


def ladder(k, x, z, y0, y1, cage_from=None, w=0.45):
    """Vertical ladder standing off a wall that faces -Z, with a hoop cage."""
    for sx in (-w / 2, w / 2):
        k.rhs((x + sx, y0, z), (x + sx, y1 + 1.1, z), 0.06, 0.03, 'steel', YELLOW, up=(0, 0, 1))
    for y in np.arange(y0 + 0.3, y1, 0.3):
        k.cyl((x - w / 2, y, z), (x + w / 2, y, z), 0.014, 'metal', GALV, n=6, caps=(False, False))
    for y in np.arange(y0 + 1.5, y1 + 0.2, 3.0):
        for sx in (-w / 2, w / 2):
            k.box((x + sx - 0.02, y - 0.03, z), (x + sx + 0.02, y + 0.03, z + 0.2), 'steel', YELLOW)
    if cage_from is not None:
        r = 0.38
        hoops = np.arange(cage_from, y1 + 1.0, 0.9)
        for y in hoops:
            pts = [(x + r * math.sin(t), y, z - r + r * math.cos(t) - 0.03) for t in np.linspace(0.45, 2 * math.pi - 0.45, 12)]
            for a, b in zip(pts[:-1], pts[1:]):
                k.sweep([(-0.02, -0.004), (0.02, -0.004), (0.02, 0.004), (-0.02, 0.004)], a, b, 'steel', YELLOW, up=(0, 1, 0))
        for t in np.linspace(0.6, 2 * math.pi - 0.6, 7):
            p = (x + r * math.sin(t), 0, z - r + r * math.cos(t) - 0.03)
            k.box((p[0] - 0.015, hoops[0], p[2] - 0.004), (p[0] + 0.015, hoops[-1], p[2] + 0.004), 'steel', YELLOW)


def beacon(k, p, n=(0, 0, -1), power=9000.0):
    """Rotating warning lamp on a bracket; lit only while the door alarms."""
    p = np.asarray(p, float)
    n = np.asarray(n, float)
    side = np.cross(UP, n)
    with k.frame(p, side, UP):
        k.cbox((-0.14, -0.1, 0.0), (0.14, 0.02, 0.34), 'steel', GRAPHITE, 0.015)
    c = p + n * 0.2 + (0, 0.02, 0)
    k.cyl(c, c + (0, 0.05, 0), 0.115, 'steel', GRAPHITE, n=12)
    k.lathe(c + (0, 0.05, 0), (0, 1, 0), [(0.1, 0.0), (0.1, 0.16), (0.07, 0.23), (0.0, 0.25)], 'beacon', BEACON, n=12)
    k.light('point', c + (0, 0.16, 0) + n * 0.25, (0, -1, 0), BEACON, power, size=0.12, group='beacon')


def stair(k, start, heading, risers, width=1.1, col=YELLOW, rails=(True, True)):
    """Straight flight climbing from `start` along the horizontal `heading`.
    Returns the point where the top landing begins."""
    start = np.asarray(start, float)
    d = unit(heading)
    run = (risers - 1) * GOING
    top = risers * RISE
    with k.frame(start, d, UP):                         # local z = d x up
        w = width / 2
        for i in range(risers - 1):
            y = (i + 1) * RISE
            k.box((i * GOING - 0.02, y - 0.035, -w), ((i + 1) * GOING, y, w), 'tread', tint(GALV, 0.62))
            k.box((i * GOING - 0.025, y - 0.06, -w), (i * GOING - 0.02, y + 0.004, w), 'paint', YELLOW, only=['-x', '+y'])
        slope = np.array([run, top - RISE, 0.0])
        for s in (-1, 1):
            k.rhs((-0.12, -0.02, s * (w + 0.012)), (run + 0.05, top - RISE - 0.02 + 0.03, s * (w + 0.012)), 0.024, 0.3, 'steel',
                  GRAPHITE, up=(0, 1, 0))
        for s, on in zip((-1, 1), rails):
            if not on:
                continue
            a = np.array([0.0, RISE, s * (w + 0.012)])
            b = a + slope
            k.tube([a + UP * 1.05, b + UP * 1.05, b + UP * 1.05 + (0.3, 0, 0)], 0.024, 'steel', col, n=8)
            k.tube([a + UP * 0.55, b + UP * 0.55], 0.019, 'steel', col, n=6)
            n = max(2, int(round(run / 1.2)))
            for i in range(n + 1):
                p = a + slope * i / n
                k.cyl(p - UP * 0.1, p + UP * 1.05, 0.021, 'steel', col, n=6, caps=(False, False))
    return start + d * run + UP * top


def deck_plate(k, lo, hi, y, thick=0.045, col=None, edge=GRAPHITE):
    """Gallery or landing deck: chequer plate on an edge frame, top at y."""
    col = col or tint(GALV, 0.6)
    x0, x1 = sorted((lo[0], hi[0]))
    z0, z1 = sorted((lo[1], hi[1]))
    k.box((x0, y - thick, z0), (x1, y, z1), 'tread', col)
    k.box((x0 - 0.02, y - 0.24, z0 - 0.02), (x1 + 0.02, y - thick, z1 + 0.02), 'steel', edge, skip=('+y',))


def hatch(k, w=1.1, h=2.1, label=None, tone=SHIP_GREY, lamp=True, sub=None):
    """Personnel pressure door in the local XY plane, facing +Z, foot at y = 0."""
    f = 0.16
    k.cbox((-w / 2 - f, 0.0, 0.0), (w / 2 + f, h + f, 0.14), 'steel', GRAPHITE, 0.02, skip=('-z',))
    k.cbox((-w / 2, 0.06, 0.1), (w / 2, h, 0.19), 'steel', tone, 0.03, skip=('-z',))
    k.box((-w / 2 + 0.12, 0.25, 0.19), (w / 2 - 0.12, 0.95, 0.2), 'steel', tint(tone, 0.85), only=['+z'])
    # port light and its retaining ring
    k.cyl((0, h - 0.55, 0.19), (0, h - 0.55, 0.205), 0.19, 'metal', BARE, n=16, caps=(False, True))
    k.cyl((0, h - 0.55, 0.205), (0, h - 0.55, 0.208), 0.15, 'void', (0.02, 0.035, 0.05), n=16, caps=(False, True))
    # dogging wheel
    c = np.array([0.0, 1.15, 0.19])
    k.cyl(c, c + (0, 0, 0.09), 0.03, 'metal', BARE, n=8)
    ring = [c + (0.17 * math.cos(t), 0.17 * math.sin(t), 0.09) for t in np.linspace(0, 2 * math.pi, 13)]
    k.tube(ring, 0.016, 'metal', BARE, n=6, caps=(False, False))
    for t in (0.5, 2.6, 4.7):
        k.tube([c + (0, 0, 0.085), c + (0.17 * math.cos(t), 0.17 * math.sin(t), 0.09)], 0.012, 'metal', BARE, n=5, caps=(False, False))
    # hinges
    for y in (0.35, h - 0.35):
        k.cyl((-w / 2 - 0.03, y - 0.1, 0.17), (-w / 2 - 0.03, y + 0.1, 0.17), 0.035, 'metal', GALV, n=8)
    # sill in warning paint, key pad, status lamp
    k.box((-w / 2 - f, 0.0, 0.14), (w / 2 + f, 0.06, 0.2), 'hazard', ORANGE, skip=('-z', '-y'))
    k.cbox((w / 2 + f + 0.08, 1.15, 0.0), (w / 2 + f + 0.3, 1.5, 0.06), 'steel', GRAPHITE, 0.01, skip=('-z',))
    k.box((w / 2 + f + 0.11, 1.34, 0.06), (w / 2 + f + 0.27, 1.46, 0.064), 'screen', tint(SCREEN, 0.9), only=['+z'])
    k.cyl((w / 2 + f + 0.19, 1.24, 0.06), (w / 2 + f + 0.19, 1.24, 0.075), 0.025, 'screen', (0.1, 0.9, 0.25), n=8)
    if lamp:
        k.cbox((-0.45, h + f + 0.12, 0.0), (0.45, h + f + 0.24, 0.16), 'steel', GRAPHITE, 0.015, skip=('-z',))
        k.box((-0.4, h + f + 0.115, 0.03), (0.4, h + f + 0.12, 0.14), 'lamp', tint(COOL, 0.22), only=['-y'])
        k.light('area', (0, h + f + 0.08, 0.09), (0, -1, 0.25), COOL, 110.0, size=0.8, size_y=0.1, spread=math.radians(150))
    if label:
        k.cbox((-w / 2 - f, h + f + 0.34, 0.0), (w / 2 + f, h + f + 0.74, 0.03), 'steel', tint(BLACK, 2.0), 0.008, skip=('-z',))
        with k.at(0, h + f + 0.44, 0.034):
            k.text(label, 0.2, 'paint', WHITE, 'cjk')
    if sub:
        with k.at(0, h - 1.0, 0.194):
            k.text(sub, 0.11, 'paint', WHITE, 'cjk')


def cabinet(k, w=0.9, h=2.0, d=0.5, tone=PALE_GREY, doors=1, lamps=True):
    """Switchgear cubicle standing on y = 0 against a wall at z = 0, facing +Z."""
    k.box((-w / 2 - 0.02, 0.0, 0.0), (w / 2 + 0.02, 0.1, d + 0.02), 'steel', GRAPHITE, skip=('-z', '-y'))
    k.cbox((-w / 2, 0.1, 0.0), (w / 2, h, d), 'steel', tone, 0.015, skip=('-z',))
    for i in range(doors):
        x0 = -w / 2 + 0.04 + i * (w - 0.08) / doors
        x1 = x0 + (w - 0.08) / doors - 0.02
        k.cbox((x0, 0.16, d), (x1, h - 0.06, d + 0.018), 'steel', tint(tone, 0.94), 0.006, skip=('-z',))
        k.cbox((x1 - 0.09, h * 0.5, d + 0.018), (x1 - 0.05, h * 0.5 + 0.2, d + 0.05), 'metal', BARE, 0.008, skip=('-z',))
        for j in range(5):
            y = 0.3 + j * 0.05
            k.box((x0 + 0.08, y, d + 0.018), (x1 - 0.14, y + 0.025, d + 0.022), 'grate', GRAPHITE, only=['+z'])
    if lamps:
        for i, c in enumerate(((0.9, 0.12, 0.05), (0.95, 0.6, 0.05), (0.1, 0.85, 0.25))):
            k.cyl((-w / 2 + 0.14 + i * 0.09, h - 0.2, d + 0.018), (-w / 2 + 0.14 + i * 0.09, h - 0.2, d + 0.035), 0.022, 'screen', c, n=8)
    k.box((-w / 2 + 0.1, h - 0.48, d + 0.018), (-w / 2 + 0.42, h - 0.3, d + 0.02), 'paint', tint(YELLOW, 0.9), only=['+z'])


def pipe(k, pts, r, col, fin='steel', bend=None, flanges=6.0, n=10, lag=False):
    """Pipe run with flanged joints every `flanges` metres of straight."""
    pts = [np.asarray(p, float) for p in pts]
    k.tube(pts, r, fin, col, n=n, bend=bend if bend is not None else r * 2.2, steps=4, caps=(True, True))
    if not flanges:
        return
    for a, b in zip(pts[:-1], pts[1:]):
        length = float(np.linalg.norm(b - a))
        d = (b - a) / max(length, 1e-6)
        m = int(length // flanges)
        for i in range(1, m + 1):
            p = a + d * (length * i / (m + 1))
            if lag:
                k.cyl(p - d * 0.03, p + d * 0.03, r * 1.06, 'metal', BARE, n=n)
            else:
                k.cyl(p - d * 0.035, p + d * 0.035, r * 1.55, fin, tint(col, 0.85), n=n)


def valve(k, p, axis, r, col=RED, wheel=(0, 1, 0)):
    """Gate valve on a pipe of radius r, hand wheel along `wheel`."""
    p = np.asarray(p, float)
    a = unit(axis)
    w = unit(wheel)
    k.cyl(p - a * r * 1.6, p + a * r * 1.6, r * 1.25, 'steel', GRAPHITE, n=10)
    for s in (-1, 1):
        k.cyl(p + a * s * r * 1.6, p + a * s * r * 1.85, r * 1.7, 'steel', GRAPHITE, n=10)
    k.cyl(p, p + w * r * 3.4, r * 0.45, 'steel', GRAPHITE, n=8)
    c = p + w * r * 3.4
    u, v, _ = k._basis(w)
    rr = r * 1.9
    ring = [c + (u * math.cos(t) + v * math.sin(t)) * rr for t in np.linspace(0, 2 * math.pi, 13)]
    k.tube(ring, r * 0.16, 'steel', col, n=5, caps=(False, False))
    for t in (0.0, 2.094, 4.189):
        k.tube([c, c + (u * math.cos(t) + v * math.sin(t)) * rr], r * 0.12, 'steel', col, n=4, caps=(False, False))


def crate(k, lo, hi, col=TAN, battens=True, fin='steel'):
    lo, hi = np.minimum(lo, hi).astype(float), np.maximum(lo, hi).astype(float)
    k.cbox(lo, hi, fin, col, 0.012)
    if battens:
        t = 0.035
        w = 0.1
        for x in (lo[0], hi[0] - w):
            k.box((x, lo[1], lo[2] - t), (x + w, hi[1], hi[2] + t), fin, tint(col, 0.82), skip=('-y',))
        for z in (lo[2], hi[2] - w):
            k.box((lo[0] - t, lo[1], z), (hi[0] + t, hi[1], z + w), fin, tint(col, 0.82), skip=('-y',))
        k.box((lo[0] - t, hi[1] - w, lo[2] - t), (hi[0] + t, hi[1] + 0.01, hi[2] + t), fin, tint(col, 0.86), skip=('-y',))


def pallet(k, x, y, z, w=1.2, d=1.0, col=TAN):
    for i in range(3):
        zz = z - d / 2 + i * (d - 0.1) / 2
        k.box((x - w / 2, y, zz), (x + w / 2, y + 0.1, zz + 0.1), 'steel', tint(col, 0.7))
    for i in range(5):
        xx = x - w / 2 + i * (w - 0.14) / 4
        k.box((xx, y + 0.1, z - d / 2), (xx + 0.14, y + 0.125, z + d / 2), 'steel', tint(col, 0.8 + 0.1 * (i % 2)))
    return y + 0.125


def drum(k, p, r=0.29, h=0.88, col=BLUE):
    p = np.asarray(p, float)
    prof = [(0.0, 0.0), (r, 0.0), (r, h * 0.33), (r * 1.03, h * 0.34), (r, h * 0.35), (r, h * 0.65), (r * 1.03, h * 0.66),
            (r, h * 0.67), (r, h), (r * 0.94, h), (r * 0.94, h - 0.02), (0.0, h - 0.02)]
    k.lathe(p, (0, 1, 0), prof, 'steel', col, n=14)
    k.cyl(p + (r * 0.55, h - 0.02, 0), p + (r * 0.55, h, 0), 0.035, 'metal', BARE, n=6)


def bottle(k, p, r=0.115, h=1.45, col=GRAPHITE, band=WHITE):
    p = np.asarray(p, float)
    prof = [(0.0, 0.0), (r, 0.01), (r, h * 0.8), (r * 0.9, h * 0.86), (r * 0.4, h * 0.94), (r * 0.4, h), (0.0, h)]
    cols = [col, col, band, band, col, col]
    k.lathe(p, (0, 1, 0), prof, 'steel', col, n=10, cols=cols)
    k.cyl(p + (0, h, 0), p + (0, h + 0.12, 0), r * 0.55, 'metal', BARE, n=8)


def flood(k, p, aim, colour=SODIUM, power=22000.0, spread=115.0, size=0.7, tone=0.75, group='main'):
    """Wall flood on a yoke. p is the yoke foot on the mounting face."""
    p = np.asarray(p, float)
    a = unit(aim)
    c = p + a * 0.42
    u, v, _ = k._basis(a)
    k.tube([p, p + a * 0.2], 0.035, 'steel', GRAPHITE, n=6)
    with k.frame(c, u, v):                       # local z = aim
        k.cbox((-0.3, -0.22, -0.2), (0.3, 0.22, 0.0), 'steel', GRAPHITE, 0.03)
        for i in range(6):
            x = -0.25 + i * 0.1
            k.box((x - 0.012, -0.2, -0.27), (x + 0.012, 0.2, -0.2), 'metal', tint(GRAPHITE, 1.4), skip=('+z',))
        k.box((-0.26, -0.18, 0.0), (0.26, 0.18, 0.012), 'lamp', tint(colour, tone), only=['+z'])
        k.box((-0.3, -0.22, 0.0), (0.3, 0.22, 0.03), 'steel', GRAPHITE, skip=('+z', '-z'))
    k.light('spot', c + a * 0.06, a, colour, power, size=size, spread=math.radians(spread), blend=0.6, group=group)


def placard(k, lines, w, h, plate=GRAPHITE, ink=WHITE, font='cjk', size=None, border=None):
    """Sign plate in the local XY plane, centred on the origin, facing +Z."""
    k.cbox((-w / 2, -h / 2, 0.0), (w / 2, h / 2, 0.025), 'steel', plate, 0.006, skip=('-z',))
    if border:
        t = 0.04
        for lo, hi in (((-w / 2 + t, -h / 2 + t), (w / 2 - t, -h / 2 + 2 * t)), ((-w / 2 + t, h / 2 - 2 * t), (w / 2 - t, h / 2 - t)),
                       ((-w / 2 + t, -h / 2 + t), (-w / 2 + 2 * t, h / 2 - t)), ((w / 2 - 2 * t, -h / 2 + t), (w / 2 - t, h / 2 - t))):
            k.box((lo[0], lo[1], 0.025), (hi[0], hi[1], 0.028), 'paint', border, only=['+z'])
    n = len(lines)
    size = size or min(h * 0.62 / n, w * 0.16)
    for i, line in enumerate(lines):
        y = (n / 2 - i - 0.5) * size * 1.35 - size * 0.36
        with k.at(0, y, 0.029):
            k.text(line, size * (1.0 if i == 0 else 0.62), 'paint', ink, font)


def tray(k, p0, p1, w=0.5, col=GALV, cables=4):
    """Cable ladder between two points at the same height, with a few cables."""
    p0 = np.asarray(p0, float)
    p1 = np.asarray(p1, float)
    d = unit(p1 - p0)
    side = unit(np.cross(UP, d))
    for s in (-1, 1):
        k.rhs(p0 + side * s * w / 2, p1 + side * s * w / 2, 0.02, 0.09, 'metal', col, up=(0, 1, 0))
    length = float(np.linalg.norm(p1 - p0))
    for i in range(int(length / 0.9) + 1):
        c = p0 + d * (0.2 + i * 0.9)
        if np.dot(c - p0, d) > length:
            break
        k.rhs(c - side * w / 2 - UP * 0.03, c + side * w / 2 - UP * 0.03, 0.03, 0.02, 'metal', col, up=(0, 1, 0), caps=(False, False))
    for i in range(cables):
        o = side * (-w / 2 + (i + 0.7) * w / (cables + 0.6))
        r = 0.022 + 0.012 * (i % 3)
        k.tube([p0 + o + UP * (r - 0.01), p1 + o + UP * (r - 0.01)], r, 'rubber', tint(RUBBER, 1.0 + 0.8 * (i % 2)), n=6)


def duct(k, pts, r, col=GALV, pitch=1.5):
    """Spiral wound round duct with joint beads."""
    pts = [np.asarray(p, float) for p in pts]
    k.tube(pts, r, 'metal', col, n=16, bend=r * 1.4, steps=5)
    for a, b in zip(pts[:-1], pts[1:]):
        length = float(np.linalg.norm(b - a))
        d = (b - a) / max(length, 1e-6)
        for i in range(1, int(length / pitch)):
            p = a + d * i * pitch
            k.cyl(p - d * 0.025, p + d * 0.025, r * 1.025, 'metal', tint(col, 0.85), n=16, caps=(False, False))


def bollard(k, p, h=1.0, r=0.085, col=YELLOW):
    p = np.asarray(p, float)
    k.cyl(p, p + UP * 0.012, r * 1.9, 'steel', GRAPHITE, n=10, caps=(False, True))
    k.lathe(p, (0, 1, 0), [(r, 0.0), (r, h - r * 0.6), (r * 0.8, h - r * 0.15), (0.0, h)], 'steel', col, n=10)
    k.cyl(p + UP * (h - 0.32), p + UP * (h - 0.2), r * 1.01, 'steel', BLACK, n=10, caps=(False, False))


def cone(k, p):
    p = np.asarray(p, float)
    k.cbox(p + (-0.19, 0, -0.19), p + (0.19, 0.03, 0.19), 'rubber', tint(ORANGE, 0.9), 0.01)
    k.lathe(p + (0, 0.03, 0), (0, 1, 0), [(0.14, 0.0), (0.09, 0.3), (0.085, 0.32), (0.06, 0.45), (0.03, 0.62), (0.0, 0.62)], 'rubber',
            ORANGE, n=10, cols=[ORANGE, WHITE, ORANGE, ORANGE, ORANGE])
