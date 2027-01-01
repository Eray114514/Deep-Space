"""The shaft, in lengths of six metres that follow on from each other: one shut, one with
nothing but ribs and glass between the car and space. The motor's rails stand at the
sides, so that the middle of the view is free. Foot of a length at y = 0, in the frame
of the car."""
from hall import COOL_WHITE, IRON_
from joinery import *

R, S = SHAFT_BACK, SHAFT_HALF
FRONT = -2.72                              # where the side walls end: no farther than the car's glass shows
L, RING = MODULE, 5.2


def build(k):
    for name, part in (('ShaftShut', shut), ('ShaftOpen', open_)):
        k.group = name
        rails(k)
        part(k)
        # the lengths above and below are lit as well
        with k.lit('Shaft.ring'):
            for d in (-L, 0, L):
                strength = 21 if name == 'ShaftShut' else 9
                k.light('area', (0, RING + d, -(R + .10)), (0, 0, -1), COOL_WHITE, strength / 2, size=2.3, size_y=.05, spread=math.radians(165), group='Shaft.ring')
                for s in (-1, 1):
                    k.light('area', (s * (S - .06), RING + d, .5 * (-R - FRONT)), (-s, 0, 0), COOL_WHITE, strength / 6, size=.5, size_y=.05, spread=math.radians(165), group='Shaft.ring')


def rails(k):
    """Guide rail and the stator of the linear motor, on both sides."""
    for s in (-1, 1):
        x = s * 1.12
        k.box((x - .075, 0, -(R + .16)), (x + .075, L, -(R + .02)), 'dark', GRAPHITE, only=['+z', '+x', '-x'])
        # teeth of the stator: one every fifteen centimetres, with the winding between them
        k.box((x - .058, 0, -(R + .172)), (x + .058, L, -(R + .16)), 'brass', (.20, .095, .045), only=['+z', '+x', '-x'])
        n = 40
        for i in range(n):
            y = (i + .5) * L / n
            k.box((x - .060, y - .046, -(R + .186)), (x + .060, y + .046, -(R + .16)), 'dark', IRON_, only=['+z', '+x', '-x', '+y', '-y'])
        # the rail proper: a T of ground steel
        g = s * 1.265
        k.box((g - .006, 0, -(R + .21)), (g + .006, L, -(R + .02)), 'steel', STEEL, only=['+z', '+x', '-x'])
        k.box((g - .035, 0, -(R + .04)), (g + .035, L, -(R + .02)), 'dark', GUN, only=['+z', '+x', '-x'])
        for y in (.75, 2.25, 3.75, 5.72):
            k.slab((g - .055, y - .05, -(R + .055)), (g + .055, y + .05, -(R + .02)), 'dark', IRON_, .005)
            for d in (-.03, .03):
                k.cyl((g - .042, y + d, -(R + .055)), (g - .042, y + d, -(R + .064)), .008, 'steel', GUN, n=6, caps=(False, True))


def ringlamp(k, back=True):
    """Once in every length a line of light goes round: what sweeps through the car."""
    y0, y1 = RING - .035, RING + .035
    with k.lit('Shaft.ring'):
        for z0, h in ((R + .035, .055),):
            k.box((-S + .02, y0 - .03, -(z0)), (S - .02, y1 + .03, -(R)), 'dark', GRAPHITE, only=['+z', '+y', '-y'])
            k.box((-S + .06, y0, -(z0 + .002)), (S - .06, y1, -(z0 + .001)), 'lamp', COOL_WHITE, only=['+z'])
        for s in (-1, 1):
            k.box((s * S, y0 - .03, -(R + .02)), (s * (S - .035), y1 + .03, -FRONT), 'dark', GRAPHITE, only=['-x' if s > 0 else '+x', '+y', '-y'])
            k.box((s * (S - .036), y0, -(R + .05)), (s * (S - .037), y1, -FRONT), 'lamp', COOL_WHITE, only=['-x' if s > 0 else '+x'])


def shut(k):
    with k.behind(R):
        k.sheet(rect(-S, 0, S, L), -.06, 'dark', INK)
        # plates between two uprights: broad joints, they go by at seven metres a second
        for y0, y1, col in ((0, 1.98, SLATE), (2.02, 3.98, (.150, .158, .166)), (4.02, 5.06, SLATE), (5.34, 6.0, SLATE)):
            k.plate(offset(rect(-.62, y0, .62, y1), .012), -.012, .04, 'panel', col, .008)
            for x0, x1 in ((-.98, -.68), (.68, .98)):
                k.plate(offset(rect(x0, y0, x1, y1), .010), -.030, .03, 'dark', GRAPHITE, .006)
        # cables in a tray, off the middle, clipped at every metre
        for i, r in enumerate((.017, .017, .011, .024, .011)):
            x = .26 + i * .052
            k.cyl((x, 0, .020), (x, L, .020), r, 'seal', ((.02, .02, .021), (.02, .02, .021), (.10, .040, .012), (.030, .031, .033), (.035, .06, .075))[i], n=12, caps=(False, False))
        for y in np.arange(.5, L, 1.0):
            if abs(y - RING) > .2:
                k.slab((.215, y - .022, -.012), (.535, y + .022, .050), 'dark', IRON_, .005)
        # ladder let into the other side
        for y in np.arange(.15, L, .30):
            if abs(y - RING) > .12:
                k.rope([(-.52, y, .0), (-.52, y, .055), (-.20, y, .055), (-.20, y, .0)], .010, 'dark', GUN, 8, .02)
        k.text('L1', .20, 'print', GREY, font='light', x=-.11, y=3.10, z=-.0115)
        k.text('R / A01', .058, 'print', GREY, font='light', x=-.11, y=2.99, z=-.0115)
        # a junction box with one small light
        k.slab((-.10, 1.15, -.012), (.12, 1.52, .060), 'dark', IRON_, .008)
        k.sheet(circle(.08, 1.48, .007, 14), .0603, 'signal', tuple(v * .7 for v in GREEN))
    for s in (-1, 1):
        with (k.rightward(S) if s > 0 else k.leftward(-S)):
            a, b = (-FRONT, -R) if s > 0 else (R, FRONT)
            k.sheet(rect(a, 0, b, L), 0, 'dark', SLATE)
            for y in (0, 1.5, 3.0, 4.5):
                k.slab((a, y + .02, -.002), (b, y + .16, .045), 'dark', IRON_, .008)
    ringlamp(k)


def open_(k):
    """Ribs every metre and a half; between them panes that meet the sky."""
    for y in (0, 1.5, 3.0, 4.5):
        y0, y1 = y + .02, y + .15
        k.slab((-S, y0, -(R + .10)), (S, y1, -(R - .10)), 'hull', (.105, .110, .116), .012, 2)
        for s in (-1, 1):
            k.slab((s * (S - .10), y0, -(R)), (s * (S + .06), y1, -FRONT), 'hull', (.105, .110, .116), .012, 2)
        for d in (y0 - .012, y1 + .002):
            k.box((-S + .1, d, -(R + .055)), (S - .1, d + .010, -(R + .005)), 'seal', RUBBER)
    for y in (.16, 1.66, 3.16, 4.66):
        with k.behind(R + .03):
            k.sheet(rect(-S + .02, y, S - .02, y + 1.35), 0, 'glass', (.018, .024, .027))
        for s in (-1, 1):
            with (k.rightward(S - .03) if s > 0 else k.leftward(-S + .03)):
                k.sheet(rect(*((-FRONT, y, -R, y + 1.35) if s > 0 else (R, y, FRONT, y + 1.35))), 0, 'glass', (.018, .024, .027))
    for s in (-1, 1):
        k.box((s * 1.185, 0, -(R + .10)), (s * 1.215, L, -(R - .06)), 'hull', (.105, .110, .116))
    ringlamp(k)
