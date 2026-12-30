"""The wall with the pressure gate: what the pilot sees behind him, and where
he comes out on foot."""
from deckplan import *
import bay_parts as parts

FACE = AFT_FACE


def build(k):
    with k.deck():
        portal(k)
        for s in (1, -1):
            with k.at(mirror=None if s > 0 else 'x'):
                ground(k, s)
        upper(k)
        control(k)


def gate(grow=0.0):
    a, h, c = OPEN_U + grow, OPEN_Y + grow, CUT + grow * .586
    return [(a, 0), (a, h - c), (a - c, h), (-a + c, h), (-a, h - c), (-a, 0)]


def portal(k):
    """A dark block round the gate, twice the height of its opening."""
    z = FACE + 1.6
    rows = [(.72, -179.6), (.72, -179.2), (1.5, FACE + .7), (1.5, z)]
    for a, b, c in zip(rows, rows[1:], (INK, IRON_PALE, IRON)):
        lo, hi = ([(x, y, r[1]) for x, y in gate(r[0])] for r in (a, b))
        n = len(lo)
        k.mesh(lo + hi, [(j, n + j, n + j + 1, j + 1) for j in range(n - 1)], 'graphite', c)
    # the floor in it: from the last plate of the gate to the first of the deck
    with k.lying():
        a = OPEN_U + 1.5
        k.sheet(rect(-a, -FACE - .02, a, 179.42), 0, 'graphite', GRAPHITE)
        k.plate(rect(-a, 178.16, a, 179.24), .003, .003, 'tread', DARK_ALLOY, .002)
    g = gate(1.5)
    for s in (None, 'x'):
        with k.at(mirror=s):
            side = [(g[0][0], 0), (11.4, 0), (11.4, 9.6), (g[1][0], 9.6), (g[1][0], g[1][1])]
            k.plate(offset(side, .03), z, 1.6, 'graphite', IRON, .08)
            k.plate(offset([(g[1][0], g[1][1]), (g[1][0], 9.6), (0, 9.6), (0, g[2][1]), (g[2][0], g[2][1])], .03), z, 1.6, 'graphite', IRON, .08)
            k.plate(cut(7.2, 1.2, 10.6, 8.4, .5), z + .12, .12, 'graphite', IRON_PALE, .04)
            k.pocket(rect(6.62, 1.2, 6.8, 8.0), z, .1, 'graphite', INK)
            k.channel_light(6.65, 1.3, 6.77, 7.9, z - .02, COOL, 60, depth=.03, gain=.6)
    head = cut(-12.4, 9.7, 12.4, 13.4, 1.0, '0011')
    k.plate(head, z + .6, 2.4, 'graphite', IRON_PALE, .1)
    k.text('A01', 1.0, 'print', WHITE, font='latin', align='l', x=-9.8, y=11.1, z=z + .6)
    k.text('STORES  /  DISPATCH', .42, 'print', WHITE, font='light', align='l', x=-7.6, y=11.38, z=z + .6, spacing=1.08)
    with k.frame((0, 9.68, z + .25), (1, 0, 0), (0, 0, 1)):
        k.channel_light(-9.6, -.16, 9.6, .16, 0, DAY, 900, depth=.05, gain=.8)


def ground(k, s):
    z = FACE
    # one row of plates between dark piers, up to the channel of the mains
    piers = (13.4, 30.2, 47.0)
    for x in piers:
        k.bar(x - 1.5, x + 1.5, 0, 48, z - .4, z + 1.7, 'graphite', IRON, .1, skip=('-z',))
        with k.at(x, 0, z + 1.7):
            for y0, y1 in ((.4, 8.8), (9.6, 21.4), (22.2, 46)):
                k.plate(rect(-1.1, y0, 1.1, y1), .12, .12, 'graphite', IRON_PALE, .04)
    for j, (a, b) in enumerate(((14.9, 28.7), (31.7, 45.5), (48.5, 61.8))):
        cells = [rect(p, .1, q, 7.4) for p, q in split(a, b, (1, 2, 1) if j % 2 else (2, 1))]
        k.field(cells, z, .3, 'shell', PANEL, gap=.06, bevel=.035)
        k.sheet(rect(a, 0, b, 10.6), z - .3, 'graphite', INK)
        for y, r in ((8.1, .16), (8.75, .22), (9.5, .16)):
            k.cyl((a, y, z - .02), (b, y, z - .02), r, 'alloy', DARK_ALLOY, n=12, caps=(False, False))
        k.bar(a, b, 10.1, 10.8, z - .3, z + .9, 'graphite', IRON, .06)
        with k.frame((0, 10.1, z + .5), (1, 0, 0), (0, 0, 1)):
            k.channel_light(a + .6, -.06, b - .6, .06, 0, DAY, 420, depth=.03, gain=.7)


def upper(k):
    z = FACE
    rows = [(11.0, 21.6), (22.3, 46.6)]
    for s in (1, -1):
        with k.at(mirror=None if s > 0 else 'x'):
            for j, (a, b) in enumerate(((14.9, 28.7), (31.7, 45.5), (48.5, 61.9))):
                for r, (y0, y1) in enumerate(rows):
                    if s > 0 and r == 0 and j < 2:
                        continue                   # the control room
                    cells = [clip(rect(p, y0, q, y1), *INSIDE) for p, q in split(a, b, ((3, 2), (1,), (2, 3))[(r + j) % 3])]
                    k.field([c for c in cells if c], z, .3, 'shell', PALE if r else PANEL, gap=.07, bevel=.04)
                k.sheet(clip(rect(a, 10.8, b, 50), *INSIDE), z - .3, 'graphite', INK)
    # the tower over the gate: dark, with one tall slot of light
    for s in (None, 'x'):
        with k.at(mirror=s):
            k.plate(offset([(1.1, 14.0), (11.6, 14.0), (11.6, 30.0), (9.4, 46.8), (1.1, 46.8)], .035), z + 1.4, 1.7, 'graphite', IRON_PALE, .12)
            k.plate(cut(3.0, 16.2, 9.4, 28.6, .8), z + 1.56, .16, 'graphite', IRON, .05)
    k.sheet(rect(-11.9, 13, 11.9, 50), z - .3, 'graphite', INK)
    k.sheet(rect(-.55, 14.6, .55, 46.2), z + .25, 'lamp', tuple(c * .22 for c in WASH))
    k.light('area', (0, 30.4, z + .5), (0, 0, 1), COOL, 900, size=.9, size_y=31, spread=math.radians(160))
    k.bar(-62, 62, 47.4, 50.4, z - .4, z + 2.6, 'graphite', IRON, .15, skip=('-z',))
    k.sheet(rect(-66.9, 50, 66.9, 57.9), z, 'graphite', GRAPHITE)
    with k.frame((0, 47.4, z + 1.8), (1, 0, 0), (0, 0, 1)):
        for a, b in split(-46, 46, [1] * 4):
            k.channel_light(a + 1, -.3, b - 1, .3, 0, WASH, 1700, depth=.08, gain=.4)


def control(k):
    """The control room of the deck: one long window that leans out."""
    a, b, y0, y1, out = 13.0, 47.4, 13.2, 19.4, FACE + 4.6
    sec = [(y0 - 1.6, FACE - .3), (y0 - 1.6, FACE + 2.6), (y0 - .5, out - .5), (y0, out - .5)]
    k.prism_x(sec + [(y0, FACE - .3)], a, b, 'graphite', IRON, caps=True)
    k.prism_x([(y1, FACE - .3), (y1, out + .9), (y1 + .5, out + 1.1), (y1 + 1.7, out - .2), (y1 + 1.7, FACE - .3)], a, b, 'graphite', IRON, caps=True)
    lo, hi = out - .5, out + .7
    n = 9
    for i in range(n + 1):
        x = a + (b - a) * i / n
        w = .45 if i in (0, n) else .09
        x = min(max(x, a + w), b - w)
        k.mesh([(x - w, y0, lo - .5), (x + w, y0, lo - .5), (x + w, y1, hi - .5), (x - w, y1, hi - .5), (x - w, y0, lo), (x + w, y0, lo), (x + w, y1, hi), (x - w, y1, hi)],
               [(4, 5, 6, 7), (0, 4, 7, 3), (5, 1, 2, 6)], 'graphite', IRON)
    k.quad((a, y0, lo - .2), (b, y0, lo - .2), (b, y1, hi - .2), (a, y1, hi - .2), 'glass', (.02, .03, .035))
    # inside: a pale back wall, two rows of consoles, light along the ceiling
    k.box((a, y0, FACE + .2), (b, y1, FACE + .21), 'shell', PALE, only=['+z'])
    k.box((a, y1 - .01, FACE), (b, y1, hi), 'graphite', GRAPHITE, only=['-y'])
    for x, only in ((a, '+x'), (b, '-x')):
        k.box((x, y0, FACE), (x + .001, y1, lo), 'graphite', IRON, only=[only])
    with k.frame((0, y1 - .02, FACE + 1.7), (1, 0, 0), (0, 0, 1)):
        for p, q in split(a, b, (1, 1, 1)):
            k.channel_light(p + .8, -.12, q - .8, .12, 0, WARM, 2600, depth=.02, gain=.8)
    for i in range(n):
        x = a + (b - a) * (i + .5) / n
        with k.pitched(x, y0 + .95, lo - 1.2, 24):
            k.plate(rounded(-1.3, 0, 1.3, .95, .05), 0, .05, 'gloss', INK, .01)
        k.bar(x - 1.6, x + 1.6, y0, y0 + .95, lo - 2.1, lo - 1.1, 'shell', SLATE, .04)
        k.sheet(rounded(x - 1.35, y0 + 2.5, x + 1.35, y0 + 4.3, .05), FACE + .24, 'gloss', INK)
        with k.at(x, y0 + 3.4, FACE + .242):
            parts.ui(k, 2.5, 1.6, ('BERTH', 'TRAFFIC', 'PRESSURE')[i % 3], seed=i)
    k.text('CONTROL', .62, 'print', GREY, font='light', align='l', x=a + 1.4, y=y0 - 1.36, z=FACE + 2.62, spacing=1.1)
