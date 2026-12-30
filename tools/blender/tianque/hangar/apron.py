"""What stands on the deck beside the pad: a short train of carriers, the gear
of a crew at work on the ship, freight that waits by the outer door. All of it
keeps clear of the ship's way (|x| < 28) and of the walk from the gate.

Berth x and z, y from the deck. PLACES are the footprints; the walker is kept
out of them by the same list in src/station/port.js, and hangartest.js looks
that nothing reaches beyond them."""
from bay_parts import *
from bay_engine import platform
from bay_fuel import cart, head
import freight

PLACES = [                       # x0, z0, x1, z1
    (30.3, -130.6, 33.0, -116.6),
    (-34.4, -107.2, -29.6, -96.4),
    (38.2, -52.4, 43.8, -42.6),
]


def build(k):
    with k.deck():
        train(k)
        crew(k)
        waiting(k)


def load(k, x, z, turn, kind=None, *args):
    """A carrier under way along +Z, and what it carries, broadside on."""
    with k.at(x, 0, z, ry=turn):
        freight.carrier(k)
        if kind:
            deep = args[2]
            with k.frame((deep / 2, .385, 0), (0, 0, -1), (0, 1, 0)):
                kind(k, *args)


def train(k):
    load(k, 31.6, -119.2, .03, freight.case, 2.7, 1.5, 1.5, SLATE, 5, True)
    load(k, 31.65, -123.6, -.02, freight.cylinders, 2.4, 1.7, .95, 1)
    load(k, 31.7, -128.1, .05, freight.case, 1.7, 1.1, 1.5, PANEL, 8, True)


def crew(k):
    # steps on wheels, a trolley, two open cases of parts, coolant on its cart
    with k.at(-32.4, 0, -99.4, ry=-math.pi / 2):
        platform(k, -1.5, 1.3, -.7, .6, 1.95)
    trolley(k, -30.6, -103.2, 1.9, seed=4)
    with k.at(-32.9, 0, -103.6, ry=1.35):
        freight.case(k, 1.7, 1.1, 1.2, SLATE, 3, True)
    crate(k, -31.0, 0, -105.6, .9, .5, .6, PANEL, turn=.5)
    crate(k, -31.05, .5, -105.55, .7, .34, .5, SLATE, turn=.8)
    cart(k, -30.6, -101.5, -1.2)
    a = spline([(-30.9, .05, -101.9), (-31.7, .05, -101.6), (-32.6, .05, -101.9), (-33.2, .05, -102.3), (-33.6, .05, -101.7), (-33.0, .05, -101.2), (-32.2, .05, -101.35)], 5)
    k.tube(a, .036, 'seal', GRAPHITE, n=10, caps=(True, True))


def waiting(k):
    with k.at(41.2, 0, -45.0, ry=-math.pi / 2):
        freight.case(k, 3.4, 1.9, 1.9, SLATE, 4, True)
        with k.at(-.35, 1.9, -.1):
            freight.case(k, 2.4, 1.5, 1.7, PANEL, 9, True)
    with k.at(41.4, 0, -48.6, ry=-1.5):
        freight.case(k, 2.4, 1.5, 1.9, PANEL, 12, True)
    load(k, 40.2, -50.2 + .0, 1.62)
