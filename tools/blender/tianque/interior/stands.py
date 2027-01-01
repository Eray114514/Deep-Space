"""Rails between the freight stands: a low kerb with a light in its toe, two
posts and one hand rail. They tell a walker where the lanes end. The first on the
left is left out: there one walks to the lifts."""
from forge import *

HEEL, TOE = 13.55, 7.05          # distance from the axis


def build(k):
    with k.into('Stores'):
        for s in (None, 'x'):
            with k.at(0, -22, 0, mirror=s):
                for i in range(1 if s is None else 0, 5):
                    rail(k, -188.86 - 6.28 * i)


def rail(k, z):
    k.prism_x([(0, z - .11), (.10, z - .11), (.14, z - .07), (.14, z + .07), (.10, z + .11), (0, z + .11)][::-1], TOE + .02, HEEL, 'graphite', IRON, caps=True)
    # the shoe that meets the lane
    k.cbox((TOE - .10, .0, z - .16), (TOE + .34, .30, z + .16), 'graphite', IRON_PALE, .02, skip=('-y',))
    k.quad((TOE - .1015, .20, z - .10), (TOE - .1015, .20, z + .10), (TOE - .1015, .225, z + .10), (TOE - .1015, .225, z - .10), 'lamp', tuple(c * .5 for c in ICE))
    k.light('area', (TOE - .13, .2, z), (-1, -.5, 0), ICE, 1.5, size=.2, size_y=.03, spread=math.radians(160))
    for x in (TOE + .16, 10.3, HEEL - .2):
        k.cbox((x - .035, .13, z - .022), (x + .035, 1.02, z + .022), 'graphite', IRON, .008)
        k.cyl((x, .13, z), (x, .17, z), .075, 'alloy', DARK_ALLOY, n=20, caps=(False, True))
    k.cyl((TOE + .06, 1.045, z), (HEEL - .1, 1.045, z), .030, 'alloy', ALLOY, n=16)
    k.cyl((TOE + .16, .60, z), (HEEL - .2, .60, z), .014, 'alloy', DARK_ALLOY, n=10)

