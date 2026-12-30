"""Head of the gate: the portal ring round the opening above the two lock
columns, and the beam that carries the name of the deck."""
from forge import *


def build(k):
    with k.gate():
        head(k)
        beam(k)


def head(k):
    """Reveal of the opening between the lock columns, from LOCK_BACK to
    FRONT: seal, leaf slot, splayed front."""
    s, t = 2.02, 2.28
    rows = [(.05, LOCK_BACK), (0, LOCK_BACK + .05), (0, s - .10), (.018, s - .09), (.018, s - .02), (0, s - .01), (0, s), (.42, s)]
    # (dark edges: a bright one a centimetre wide glitters from across the stores)
    fins = ['graphite', 'graphite', 'seal', 'seal', 'seal', 'graphite', 'graphite']
    cols = [SLATE, GRAPHITE, RUBBER, RUBBER, RUBBER, IRON, INK]
    k.moulding(rows, fins, cols, 'top')
    rows = [(.42, t), (0, t), (0, t + .01), (.018, t + .02), (.018, t + .09), (0, t + .10), (0, FRONT - .30), (.02, FRONT - .28), (.02, FRONT - .22),
            (0, FRONT - .20), (0, FRONT - .16), (.16, FRONT)]
    fins = ['graphite', 'graphite', 'seal', 'seal', 'seal', 'graphite', 'lamp', 'lamp', 'lamp', 'graphite', 'graphite']
    lamp = tuple(c * .62 for c in ICE)
    cols = [INK, IRON, RUBBER, RUBBER, RUBBER, GRAPHITE, INK, lamp, INK, GRAPHITE, SLATE]
    fins[6] = fins[8] = 'graphite'
    k.moulding(rows, fins, cols, 'top')
    k.moulding([(.42, s), (.42, t)], 'void', INK, 'top')
    with k.overhead(OPEN_Y + .02, FRONT - .25):
        k.light('area', (0, 0, .02), (0, 0, 1), ICE, 90, size=7.2, size_y=.06, spread=math.radians(170))


def beam(k):
    """The front above the opening: two cheeks that follow the cut corner and
    a long calm fascia between them."""
    z = FRONT
    o = opening(.16)
    a, c = OPEN_U + .16, o[2][1]
    # soffit ring right over the splay
    inner = [o[2], o[3], o[4], o[5][:1] + (o[5][1],)]
    outline = [(RING_U, 6.10), (RING_U, RING_Y - .62), (RING_U - .62, RING_Y), (-RING_U + .62, RING_Y), (-RING_U, RING_Y - .62), (-RING_U, 6.10),
               (-a, 6.10)] + [(-a, c), (-a + (o[2][0] - o[3][0]), o[3][1]), (o[3][0], o[3][1]), (a, c), (a, 6.10)]
    # ring front in three plates with open joints at the corners
    x1 = o[3][0]
    right = [(a, 6.115), (RING_U, 6.115), (RING_U, RING_Y - .62), (RING_U - .62, RING_Y), (x1 + .30, RING_Y), (x1 + .30, o[3][1]), (x1, o[3][1]), (a, c)]
    for side in (None, 'x'):
        with k.at(mirror=side):
            k.plate(offset(right, .006), z, .30, 'shell', PANEL, .012, edge=('graphite', INK))
            for x, y in ((a + .12, 6.24), (RING_U - .12, 6.24), (RING_U - .12, RING_Y - .72), (RING_U - .72, RING_Y - .12), (x1 + .42, RING_Y - .12), (x1 + .42, o[3][1] + .12)):
                k.screw(x, y, z, .013)
    mid = rect(-x1 - .30, o[3][1], x1 + .30, RING_Y)
    k.plate(offset(mid, .006), z, .30, 'shell', PANEL, .012, edge=('graphite', INK))
    k.sheet([(-RING_U + .05, 6.13), (-a - .02, 6.13), (-a - .02, c), (-x1, o[3][1] + .02), (x1, o[3][1] + .02), (a + .02, c), (a + .02, 6.13), (RING_U - .05, 6.13),
             (RING_U - .05, RING_Y - .66), (RING_U - .64, RING_Y - .05), (-RING_U + .64, RING_Y - .05), (-RING_U + .05, RING_Y - .66)], z - .06, 'graphite', INK)
    for s in (-1, 1):
        k.box((s * RING_U - .001, 6.1, WALL), (s * RING_U, RING_Y - .62, z - .2), 'graphite', GRAPHITE)
    k.box((-RING_U + .62, RING_Y - .02, WALL - .5), (RING_U - .62, RING_Y - .01, z - .2), 'graphite', GRAPHITE, only=['+y'])
    # name of the deck, printed once
    k.text('A01', .68, 'print', WHITE, font='latin', align='l', x=-3.35, y=7.31, z=z)
    k.text('FLIGHT DECK', .30, 'print', WHITE, font='light', align='l', x=-1.62, y=7.63, z=z, spacing=1.08)
    k.text('TIANQUE  /  RHEA ORBIT', .125, 'print', WHITE, font='light', align='l', x=-1.60, y=7.34, z=z, spacing=1.12)
    # beam above the ring
    zb = WALL + .42
    y0, y1 = RING_Y + .10, WALL_Y
    cells = [rect(x, y0, x + 2.68, y1) for x in (-6.70, -4.02, -1.34, 1.34, 4.02)]
    k.field(cells, zb, .05, 'shell', SLATE, gap=.014, bevel=.010, backing=rect(-6.70, y0, 6.70, y1))
    k.box((-6.70, y0, WALL - .4), (6.70, y1, zb - .05), 'graphite', GRAPHITE, only=['+y', '-y', '+x', '-x'])
    # A lamp bar hangs clear of the beam. It washes the name and throws a pool
    # of light on the floor in front of the gate.
    y, w = 9.35, 5.7
    k.prism_x([(y - .06, w - .10), (y - .075, w - .06), (y - .075, w + .10), (y + .05, w + .14), (y + .09, w + .06), (y + .06, w - .08)], -5.4, 5.4, 'graphite', GRAPHITE, caps=True)
    for x in (-4.6, 0, 4.6):
        k.cyl((x, y + .05, w + .02), (x, y + 1.7, w + .02), .022, 'alloy', DARK_ALLOY, n=12)
    with k.overhead(y - .078, w + .02):
        k.channel_light(-5.3, -.045, 5.3, .045, 0, DAY, 460, depth=.012)
    k.light('area', (0, y - .12, w - .14), (0, -.52, -.85), DAY, 520, size=10.6, size_y=.08, spread=math.radians(150))
