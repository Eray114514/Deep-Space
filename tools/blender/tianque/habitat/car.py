"""The car of the lift: a quiet box with one wall of glass. People stand in it for twelve
seconds with nothing to do but look at it, so the plates are thin, the joints real, and the
hand finds a rail that is warm."""
import cabin
from hall import IRON_
from joinery import *
from landing import button, grooved, leaves

A, H = CAR_HALF, CAR_H
F, B = CAR_FRONT, CAR_BACK
HEAD = DOOR_HEAD
JOINT = .005
SOFT_WHITE = (1.0, .95, .88)
GLASS = (-.90, .10, .90, 2.29)


def build(k):
    k.group = 'Car'
    floor(k)
    for s in (-1, 1):
        side(k, s)
    front(k)
    back(k)
    ceiling(k)
    grooved(k, F - .006, SILL_GAP[0], (CAR_DOOR[0] + CAR_DOOR[1]) / 2, DOOR_HALF + .02)
    leaves(k, 'CarDoor', CAR_DOOR[1], CAR_DOOR[0], -1)
    k.anchor('car.floor', at=(0, 0, -(F + B) / 2), look=(0, 0, -1))
    # light of the shaft as the bake knows it: an even glow behind the glass
    with k.lit('Car.glass'):
        k.lamp((0, 1.25, -(B - .70)), (0, 0, -1), (1, 1, 1), 26, 2.1, 2.6, 170)


def floor(k):
    with k.level(0):
        o = rect(-A, B, A, F - .006)
        k.plate(offset(o, .045), .0, .004, 'floor', (.070, .073, .077), .0015, steps=1)
        k.sheet(offset(o, .036), -.001, 'dark', INK)
        k.sheet(o, .0004, 'alloy', GUN, [offset(o, .037)])
        # two narrow lines show where the wheels of a trolley go
        for x in (-.44, .44):
            k.sheet(rect(x - .003, B + .06, x + .003, F - .07), .0004, 'alloy', GUN)


def side(k, s):
    with (k.rightward(A) if s > 0 else k.leftward(-A)):
        a, b = (-F, -B) if s > 0 else (B, F)
        lines = [a + (b - a) * i / 3 for i in range(4)]
        k.sheet(rect(a, 0, b, H), -.019, 'dark', INK)
        for p, q in zip(lines, lines[1:]):
            with k.along('y'):
                k.plate(offset(rect(p, .125, q, .885), JOINT / 2), 0, .018, 'panel', ASH, .0018)
                k.plate(offset(rect(p, .985, q, 2.335), JOINT / 2), 0, .018, 'panel', FROST, .0018)
        # veneer behind the rail: the one warm thing in here
        with k.along('x'):
            k.plate(rect(a + .002, .889, b - .002, .981), -.006, .012, 'wood', WALNUT, .001, steps=1)
        kick(k, a, b)
        rail(k, a + .10, b - .10)
        # shadow gap with a thread of light under the ceiling
        k.box((a, 2.339, -.018), (b, 2.341, 0), 'dark', INK, only=['+y'])
        with k.lit('Car.lamp'):
            k.box((a + .02, 2.352, -.0175), (b - .02, 2.360, -.0170), 'lamp', tuple(c * .55 for c in SOFT_WHITE), only=['+z'])
            k.lamp(((a + b) / 2, 2.356, -.012), (0, .5, 1), SOFT_WHITE, 2.6, b - a - .06, .008, 165)
        # air comes in low, through slots milled in the foot
        m = (a + b) / 2
        holes = [slot(m - .23, m + .23, .150 + i * .014, .0032, 5) for i in range(5)]
        k.plate(rounded(m - .26, .136, m + .26, .220, .008, 5), .0018, .0018, 'dark', SLATE, .0006, holes, steps=1)
        k.sheet(rounded(m - .258, .138, m + .258, .218, .007, 5), .0002, 'void', INK)
        if s < 0:                                             # inspection cover, by the door
            x0, y0 = b - .52, 1.98
            o = rounded(x0, y0, x0 + .36, y0 + .26, .012, 5)
            k.sheet(offset(o, -.003), .0003, 'dark', INK)
            k.plate(o, .0014, .0014, 'panel', FROST, .0008)
            for x, y in ((.024, .024), (.336, .024), (.024, .236), (.336, .236)):
                k.screw(x0 + x, y0 + y, .0014, .0042)


def kick(k, a, b):
    k.plate(rect(a, .002, b, .118), -.004, .012, 'alloy', GUN, .0012, steps=1)
    k.box((a, 0, -.018), (b, .002, .0), 'dark', INK, only=['+z', '+y'])


def rail(k, a, b):
    """An oval of walnut on brass feet."""
    y, z = .935, .058
    sec = [(y + .0195 * math.sin(t), z + .0125 * math.cos(t)) for t in np.linspace(0, 2 * math.pi, 25)[:-1]]
    with k.along('x'):
        k.section(sec, a + .012, b - .012, 'wood', tuple(c * 1.12 for c in WALNUT), caps=False)
    for x, s in ((a + .012, -1), (b - .012, 1)):
        rows = [[(x + s * .013 * math.sin(p), y + (.0195 * math.cos(p)) * math.sin(t), z + (.0125 * math.cos(p)) * math.cos(t)) for t in np.linspace(0, 2 * math.pi, 25)[:-1]] for p in np.linspace(0, math.pi / 2, 6)]
        k.loft(rows if s > 0 else [r[::-1] for r in rows], 'brass', BRASS, True)
    for i in range(3):
        x = a + .12 + (b - a - .24) * i / 2
        k.turned((x, y, -.006), [(.017, 0), (.017, .003), (.0085, .0050), (.0075, .012), (.0075, z + .006 - .010)], 'brass', BRASS, 30, (0, 0, 1))


def front(k):
    """Either side of the door, and over it. The operating plate is on the right as one faces the door."""
    with k.ahead(F):                                          # faces someone in the car who looks at the door
        a, b = DOOR_HALF, A
        k.sheet(rect(-A, 0, A, H), -.019, 'dark', INK, [rect(-a - .002, 0, a + .002, HEAD + .002)])
        for x0, x1 in ((-b, -a), (a, b)):
            with k.along('y'):
                k.plate(offset(rect(x0, .125, x1, 2.335), JOINT / 2), 0, .018, 'panel', FROST, .0018)
            kick(k, x0, x1)
        k.plate(offset(rect(-a, HEAD, a, 2.335), JOINT / 2), 0, .018, 'panel', FROST, .0018)
        # the frame of the opening goes back to the leaves
        z = F - (CAR_DOOR[0] - .004)
        for s in (-1, 1):
            k.box((s * a, .0, z), (s * (a + .001), HEAD, -.0005), 'alloy', ALLOY, only=['-x' if s > 0 else '+x'])
            k.box((s * a, .0, z - .001), (s * (a + .30), HEAD, z), 'void', INK, only=['-z'])
        k.box((-a, HEAD, z), (a, HEAD + .001, -.0005), 'alloy', ALLOY, only=['-y'])
        operating(k, .865)
        # over the door: where it is
        k.anchor('car.over', at=(0, 2.268, .001))
    # beyond the car's own leaves: its front face as the gap shows it
    with k.behind(SILL_GAP[0] - .004):
        for s in (-1, 1):
            k.box((s * (DOOR_HALF + .001), 0, -.05), (s * 1.30, HEAD + .09, 0), 'dark', GRAPHITE, only=['+z', '-x' if s > 0 else '+x'])
        k.box((-1.30, HEAD + .001, -.05), (1.30, HEAD + .15, 0), 'dark', GRAPHITE, only=['+z', '-y'])
    k.box((-1.3, HEAD + .15, .2), (1.3, HEAD + .151, .36), 'void', INK)


def operating(k, x):
    y0, y1 = .90, 1.72
    o = rounded(x - .115, y0, x + .115, y1, .016, 6)
    k.sheet(offset(o, -.0035), .0003, 'dark', INK)
    k.plate(o, .0060, .0060, 'dark', GRAPHITE, .0022)
    face = offset(o, .0065)
    k.plate(face, .0068, .0014, 'alloy', GUN, .0007)
    glass = rounded(x - .090, 1.375, x + .090, 1.650, .009, 5)
    k.plate(glass, .0076, .0018, 'gloss', INK, .0007)
    k.picture(x - .084, 1.392, x + .084, 1.6272, .0078, page('car'), gain=.85)
    k.anchor('car.screen', at=(x, 1.51, .0078), size=[.168, .2352])
    for name, y, on in (('car.b', 1.285, True), ('car.a', 1.200, False)):
        button(k, x, y, .0068, name, on, .0215)
        k.anchor('car.button.' + ('ring' if name == 'car.b' else 'a01'), at=(x, y, .013))
    # doors and help: two smaller keys, a mesh for the voice
    for dx, col in ((-.036, GREY), (.036, OCHRE)):
        k.turned((x + dx, 1.098, .0068), [(.0165, 0), (.0165, .0018), (.0150, .0028), (.0128, .0028), (.0122, .0042), (.0105, .0048), (0, .0042)], 'dark', tuple(c * .5 for c in col), 36, (0, 0, 1))
    k.sheet([(x - .0425, 1.0945), (x - .0425, 1.1015), (x - .0475, 1.098)][::-1], .0118, 'print', WHITE); k.sheet([(x - .0295, 1.0945), (x - .0245, 1.098), (x - .0295, 1.1015)], .0118, 'print', WHITE)
    holes = [circle(x + (i - 4 + .5 * (j % 2)) * .0082, 1.000 + j * .0071, .0019, 8) for j in range(5) for i in range(8)]
    for h in holes:
        k.sheet(h, .0070, 'void', INK)
    k.turned((x, .945, .0068), [(.0095, 0), (.0095, .0012), (.0080, .0016), (0, .0016)], 'steel', STEEL, 30, (0, 0, 1))
    k.box((x - .0009, .9405, .0083), (x + .0009, .9495, .0085), 'void', INK, only=['+z'])


def back(k):
    """The glass, floor to ceiling: a pane in a dark frame, posts at the corners, the rail across."""
    x0, y0, x1, y1 = GLASS
    hole = rounded(x0, y0, x1, y1, .060, 7)
    with k.behind(B):
        k.plate(rect(-A, .0, A, H), 0, .030, 'dark', SLATE, .002, [offset(hole, -.020)])
        cabin.ring(k, hole, [(-.020, -.001), (-.020, .009), (-.017, .012), (-.004, .012), (0, .009), (0, -.022), (.010, -.030), (.010, -.040)], 'dark', GRAPHITE)
        cabin.ring(k, hole, [(.010, -.040), (.018, -.040), (.020, -.043), (.020, -.060)], 'seal', RUBBER)
        k.sheet(offset(hole, .014), -.050, 'glass', (.02, .026, .028))
        cabin.ring(k, hole, [(.020, -.062), (.020, -.090), (.002, -.105), (-.030, -.105)], 'dark', GRAPHITE)
        rail(k, -.86, .86)
        for s in (-1, 1):
            k.rope([(s * .74, .935, .052), (s * .74, .935, -.047)], .0070, 'brass', BRASS, 16)
        # what runs on the rails of the shaft: two shoes one can see through the glass
        for s in (-1, 1):
            for y in (.24, 2.14):
                k.slab((s * 1.02 - .05, y - .07, -.16), (s * 1.02 + .05, y + .07, -.02), 'dark', IRON_, .008)


def ceiling(k):
    with k.under(H):                                          # Y = -w
        lo, hi = -F, -B
        o = rect(-A, lo, A, hi)
        k.sheet(o, -.001, 'dark', INK)
        # a floating plate, drawn in from the walls all round; the light is let into it
        pane = rounded(-.50, lo + .52, .50, hi - .52, .10, 8)
        raft = rounded(-A + .075, lo + .075, A - .075, hi - .075, .045, 6)
        k.plate(raft, .070, .024, 'panel', FROST, .003, [pane])
        k.band(pane, offset(pane, .030), .068, .040, 'panel', FROST)
        with k.lit('Car.lamp'):
            k.sheet(offset(pane, .030), .040, 'lamp', tuple(c * .85 for c in SOFT_WHITE))
            k.lamp((0, (lo + hi) / 2, .044), (0, 0, 1), SOFT_WHITE, 19, .90, .86, 165)
        # fans: two fields of slots; an outline of the way out for whoever repairs it
        for y in (lo + .30, hi - .30):
            for i in range(4):
                s = slot(-.30, .30, y - .024 + i * .016, .0036, 5)
                k.sheet(s, .0704, 'void', INK)
        for x in (-.84, .84):
            for y in (lo + .16, hi - .16):
                k.screw(x, y, .070, .0050)
        k.turned((-.72, (lo + hi) / 2, .070), [(.026, 0), (.026, .003), (.020, .006), (.016, .018), (.010, .024), (0, .026)], 'gloss', INK, 34, (0, 0, 1))
