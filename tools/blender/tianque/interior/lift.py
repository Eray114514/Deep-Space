"""Crew lifts in the recess left of the gate: two doors, a call post and a
bench. Nobody gets closer than the edge of the walkway, so what counts is
proportion, the depth of the frames and the light."""
from forge import *

BACK = BAY_BACK
DOORS = [(9.55, 'L1', 'HABITAT RING'), (13.15, 'L2', 'CONCOURSE')]     # centre, name, where it goes
HALF, HEAD = 1.02, 2.34            # half width and height of a door opening
SILL = .02


def build(k):
    with k.gate():
        with k.at(mirror='x'):
            shell(k)
            for c, name, to in DOORS:
                door(k, c, name, to)
            post(k, (DOORS[0][0] + DOORS[1][0]) / 2)
            bench(k)


def shell(k):
    """Back wall in tall plates between the doors, cheeks, ceiling, plinth."""
    z = BACK
    edge = HALF + .17
    a, b = DOORS[0][0], DOORS[1][0]
    cells = [rect(BAY_U0 + .02, .12, a - edge, 2.62), rect(a + edge, .12, b - edge, 2.62), rect(b + edge, .12, BAY_U1 - .02, 2.62)]
    k.field(cells, z, .045, 'shell', [PANEL, PALE, PALE], gap=.012, bevel=.008)
    k.field([rect(BAY_U0 + .02, 2.64, (a + b) / 2, BAY_Y - .16), rect((a + b) / 2, 2.64, BAY_U1 - .02, BAY_Y - .16)], z, .045, 'shell', SLATE, gap=.012, bevel=.008)
    k.sheet(rect(BAY_U0, 0, BAY_U1, BAY_Y), z - .046, 'graphite', INK, [rect(c - HALF - .1, 0, c + HALF + .1, HEAD + .1) for c, *_ in DOORS])
    for u0, u1 in ((BAY_U0, a - edge), (a + edge, b - edge), (b + edge, BAY_U1)):
        k.box((u0, 0, z - .05), (u1, .11, z - .02), 'graphite', GRAPHITE, only=['+z', '+y'])
    # cheeks: one plate each, the reveal of the wall in front
    k.box((BAY_U0 - .01, 0, z), (BAY_U0, BAY_Y, WALL), 'shell', PANEL, only=['+x'])
    k.box((BAY_U1, 0, z), (BAY_U1 + .01, BAY_Y, WALL), 'shell', PANEL, only=['-x'])
    for y in (1.02, 2.62):
        k.box((BAY_U0 - .002, y, z), (BAY_U0 + .001, y + .012, WALL), 'graphite', INK, only=['+x'])
        k.box((BAY_U1 - .001, y, z), (BAY_U1 + .002, y + .012, WALL), 'graphite', INK, only=['-x'])
    # a cove along the top of the back wall washes the doors
    with k.overhead(BAY_Y - .006, z + .14):
        k.channel_light(BAY_U0 + .1, -.035, BAY_U1 - .1, .035, 0, DAY, 330, depth=.02)
    k.box((BAY_U0, BAY_Y - .16, z + .22), (BAY_U1, BAY_Y - .005, z + .24), 'graphite', GRAPHITE, only=['+z', '-z', '-y'])


def door(k, c, name, to):
    z = BACK
    with k.at(x=c):
        # deep frame, splayed inward, with a thin line of light on the inner edge
        for s in (None, 'x'):
            with k.at(mirror=s):
                prof = [(HALF + .165, z - .02), (HALF + .165, z + .085), (HALF + .145, z + .10), (HALF + .05, z + .10), (HALF, z + .02), (HALF, z - .24)]
                pts, faces = [], []
                for y in (0, HEAD):
                    pts += [(x, y, w) for x, w in prof]
                n = len(prof)
                faces = [(i, i + n, i + n + 1, i + 1) for i in range(n - 1)]
                k.mesh(pts, faces, 'graphite', GRAPHITE)
                k.box((HALF - .002, .05, z - .11), (HALF - .001, HEAD - .02, z - .095), 'lamp', tuple(q * .45 for q in ICE), only=['-x'])
        k.box((-HALF - .165, HEAD, z - .24), (HALF + .165, HEAD + .165, z + .10), 'graphite', GRAPHITE, only=['+z', '-y', '+y', '+x', '-x'])
        # two leaves, one narrow light in each, a proud meeting edge
        zd = z - .20
        for s in (-1, 1):
            x0, x1 = (-HALF, -.006) if s < 0 else (.006, HALF)
            slit = rounded(s * .30 - .055, .86, s * .30 + .055, 2.06, .02)
            leaf = rect(x0, SILL, x1, HEAD)
            k.plate(leaf, zd, .05, 'shell', PALE, .008, holes=[slit])
            k.sheet(slit, zd - .03, 'gloss', INK)
            k.box((min(s * .30 - .055, s * .30 + .055), .86, zd - .029), (max(s * .30 - .055, s * .30 + .055), 2.06, zd - .028), 'lamp', tuple(q * .16 for q in WARM), only=['+z'])
            e0, e1 = sorted((s * .012, s * .105))
            k.plate(rect(e0, SILL + .01, e1, HEAD - .01), zd + .018, .018, 'alloy', DARK_ALLOY, .006)
            k.pocket(rounded(s * .56 - .13, 1.02, s * .56 + .13, 1.10, .012), zd + .0005, .022, 'graphite', INK, ('graphite', GRAPHITE))
            k.plate(rect(x0 + (.03 if s < 0 else .11), .06, x1 - (.11 if s < 0 else .03), .34), zd + .003, .003, 'alloy', DARK_ALLOY, .002)
        k.sheet(rect(-.007, 0, .007, HEAD), zd - .049, 'graphite', INK)
        k.box((-HALF, 0, z - .24), (HALF, .012, z + .10), 'steel', ALLOY, only=['+y', '+z'])
        # position of the car, over the door
        k.plate(rounded(-.36, HEAD + .038, .36, HEAD + .128, .012), z + .106, .006, 'gloss', INK, .002)
        k.text(name, .056, 'print', WHITE, font='latin', x=-.31, y=HEAD + .055, z=z + .1065)
        k.text(to, .034, 'print', GREY, font='light', x=-.13, y=HEAD + .066, z=z + .1065, spacing=1.08)
        k.box((.27, HEAD + .072, z + .1065), (.31, HEAD + .094, z + .108), 'signal', GREEN if name == 'L1' else AMBER)


def post(k, x):
    """Call panel on the plate between the doors."""
    z = BACK
    hole = rounded(x - .13, 1.06, x + .13, 1.58, .02)
    k.plate(hole, z + .014, .014, 'graphite', GRAPHITE, .004)
    k.plate(rounded(x - .105, 1.30, x + .105, 1.555, .010), z + .016, .004, 'gloss', INK, .0015)
    k.text('LIFTS', .030, 'print', WHITE, font='latin', align='c', x=x, y=1.50, z=z + .0165)
    for y, on in ((1.43, True), (1.37, False)):
        k.sheet([(x - .022, y - .012), (x + .022, y - .012), (x, y + .016)] if on else [(x - .022, y + .012), (x, y - .016), (x + .022, y + .012)], z + .0165, 'signal' if on else 'print', ICE if on else GREY)
    for i, y in enumerate((1.22, 1.13)):
        k.lathe((x, y, z + .013), (0, 0, 1), [(.030, 0), (.030, .006), (.027, .008), (.022, .008), (.021, .005), (0, .005)], 'steel', STEEL, n=28)
    k.text('CREW LIFTS', .10, 'print', GREY, font='light', align='c', x=x, y=2.20, z=z, spacing=1.1)


def bench(k):
    """A slab bench let into the wall right of the doors."""
    z = BACK
    u0, u1 = DOORS[1][0] + HALF + .42, BAY_U1 - .10
    k.plate(rect(u0, .40, u1, .455), z + .52, .52, 'graphite', GRAPHITE, .006)
    k.cbox((u0 + .02, .455, z + .03), (u1 - .02, .515, z + .50), 'soft', CLOTH, .014)
    k.plate(rect(u0 + .02, .62, u1 - .02, .98), z + .055, .055, 'soft', CLOTH, .016)
    k.box((u0, .30, z), (u1, .40, z + .05), 'graphite', INK)
    k.channel_light(u0 + .05, .372, u1 - .05, .384, z + .052, ICE, 3, depth=.008, gain=.5)
