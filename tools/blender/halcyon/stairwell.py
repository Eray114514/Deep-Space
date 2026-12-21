"""HALCYON VII split deck. Game metres, habitation deck at y=0.

The handrail follows the stairs, the overhead follows the pressure hull.
The rail returns into its end frames, leaving the full walking lane clear.
"""
from math import atan, cos, pi, sin
from mathutils import Matrix, Vector

from .habitation import (UP, SOFT_WHITE, WARM, bar, cushion, fastener, grille,
                         lamp_strip, panel, placard)

FWD = Vector((0, 0, -1))
SLOPE = 1.04 / 1.62
ROOF = .55 / 1.83
ROOF_ROT = Matrix.Rotation(atan(ROOF), 3, 'X')
DOWN = ROOF_ROT @ -UP
ALONG = ROOF_ROT @ -FWD


def ceiling(k):
    # A slim return duct continues the centre spine over the hab aisle.
    centre = Vector((0, 3.255, -3.895))
    def tray(key, x, drop, length, width, thickness, bevel=.004):
        bar(k, key, (width, thickness, length), centre + Vector((x, 0, 0)) + DOWN * drop,
            bevel, 'overhead', ROOF_ROT, lit=.16 if width > .10 else 0)

    tray('habFrame', 0, .030, 1.88, .538, .090, .016)
    for i, t in enumerate((-.58, 0, .58)):
        p = centre + ALONG * t + DOWN * .080
        panel(k, 'habPanel', p, DOWN, ALONG, .494, .565, depth=.012, chamfer=.008, name='duct-cover')
        if i == 1:
            grille(k, p, DOWN, ALONG, .32, .33, slats=12, depth=.012)
        for x in (-.208, .208):
            for dz in (-.233, .233):
                fastener(k, p + Vector((x, 0, 0)) + ALONG * dz, DOWN, .009, 'metal')
    for s in (-1, 1):
        for t in (-.454, .454):
            p = centre + ALONG * t + Vector((s * .56, 0, 0)) + DOWN * .019
            panel(k, 'habHeadliner', p, DOWN, ALONG, .54, .892, step=.08, chamfer=.009,
                  depth=.025, name='ceiling-liner')
        tray('habFrame', s * .939, .035, 1.88, .192, .105, .017)
        tray('metalDark', s * .932, .088, 1.79, .081, .016)
        tray('habSteel', s * .859, .091, 1.84, .017, .013)
        tray('lampHab', s * .932, .098, 1.53, .033, .009)
        # Raking light across the woven panels. Match the emissive slot above it.
        lamp_strip((s * .91, 3.127, -3.91), 5.5, SOFT_WHITE, .042, 1.52,
                   aim=(s * .18, -1, -.14), along=ALONG)
        for t in (-.892, 0, .892):
            bar(k, 'habFrame', (.59, .051, .036), centre + Vector((s * .563, 0, 0)) +
                ALONG * t + DOWN * .028, .006, 'head-bow', ROOF_ROT)


def rail(k, s):
    # Tangent bends through 90 degrees into two wall sockets. The ends and
    # centre saddle carry the load, so no freestanding square stanchions.
    axis = Vector((0, SLOPE, -1)).normalized()
    n = Vector((s, 0, 0))
    mid = Vector((s * .877, 1.482, -4.01))
    run, radius = .821, .080
    bends = []
    for end in (-1, 1):
        origin = mid + axis * (end * run) + n * radius
        bend = [origin + radius * (axis * (end * sin(a)) - n * cos(a))
                for a in (i * pi / 16 for i in range(9))]
        foot = bend[-1] + n * .109
        bend.append(foot)
        bends.append(bend)
        k.rev('metalDark', [(.031, .016), (.038, .024), (.038, .047), (.069, .056),
                            (.073, .061), (.073, .106)], origin + axis * (end * radius), n, 20, 'handrail-rose')
        k.rev('metal', [(.032, .018), (.039, .022), (.039, .03)], bend[-2], n, 20, 'socket-ring')
        # A narrow signal-orange ring marks each end of the grip.
        for key, start, stop, r in [('metal', .691, .731, .032), ('paintYellow', .735, .751, .031)]:
            k.rev(key, [(.026, start), (r, start + .003), (r, stop - .003), (.026, stop)],
                  mid, axis * end, 20, 'grip-ferrule')
    k.tube('metal', bends[0][::-1] + bends[1], .026, 20, 'handrail')
    k.rev('rubber', [(.026, -.699), (.031, -.686), (.031, .686), (.026, .699)],
          mid, axis, 24, 'grip')
    k.rev('trim', [(.029, -.033), (.036, -.027), (.036, .027), (.029, .033)],
          mid, axis, 20, 'grip-saddle')
    k.tube('metalDark', [mid, mid + n * .176], .022, 16, 'rail-brace')


def lining(k, s):
    n = Vector((-s, 0, 0))
    # Three frames support the rail. The longer forward upright also carries
    # a vertical emergency grip for the step down from the flight deck.
    for z in (-4.71, -4.01, -3.31):
        high = 2.98 - ROOF * (z + 2.98)
        low = max(0, -SLOPE * (z + 3.34) - .08)
        y = (low + high) / 2
        bar(k, 'habFrame', (.089, high - low, .162), (s * 1.058, y, z), .012, 'stair-frame', lit=.12)
        bar(k, 'trim', (.018, high - low - .12, .028), (s * 1.011, y, z - .047), .006, 'frame-bead')
        for h in (high - .22, low + .23):
            fastener(k, (s * 1.013, h, z + .018), n, .012, 'metal')
    for z, top, base in ((-4.36, 3.22, .67), (-3.66, 3.00, .21)):
        width = .531
        # The upper and lower pieces step with the flight. A dark open
        # reveal separates the impact pad from the formed kick panel.
        pad = base + 1.66
        panel(k, 'habCabinet', (s * 1.064, (top+base)/2, z), n, UP, width, top-base,
              step=.075, depth=.045, chamfer=.009, name='liner-tray')
        panel(k, 'habPanel', (s * 1.050, base+.765, z), n, UP, width-.016, .553,
              step=.073, depth=.022, press=(.036, .008), name='scuff-plate')
        # Brushed steel where boots land, rubber where a carried case swings.
        panel(k, 'habSteel', (s * 1.045, base+.244, z), n, UP, width-.016, .462,
              step=.073, depth=.024, chamfer=.006, name='kick-plate')
        for dy in (.035, .453):
            for dz in (-.236, .236):
                fastener(k, (s * 1.045, base + dy, z + dz), n, .010, 'metal')
        for i in range(3):
            y = base + .655 + i * .088
            bar(k, 'metalDark', (.012, .038, .424), (s * 1.052, y, z), .003, 'rub-rail-seat')
            bar(k, 'rubber', (.026, .024, .402), (s * 1.045, y, z), .009, 'rub-rail')
        grille(k, (s * 1.055, base + .329, z), n, UP, .329, .13, 6, 'metalDark')
        bar(k, 'metalDark', (.027, .072, .389), (s * 1.042, base+.185, z), .009, 'step-light')
        bar(k, 'lampWarm', (.006, .012, .29), (s * 1.027, base+.169, z), .002, 'step-lens')
        panel(k, 'trim', (s * 1.052, pad, z), n, UP, width-.014, 1.098,
              depth=.022, chamfer=.009, name='bumper-rim')
        cushion(k, 'wallSoft', (s * 1.049, pad, z), n, UP, width-.046, 1.062,
                loft=.035, channels=5, piping='habFabric', name='ribbed-bumper')
        # The flutes end behind a formed lip, so the seams do not leave notches.
        for end in (-1, 1):
            bar(k, 'habFrame', (.040, 1.096, .030), (s * 1.041, pad, z + end * (width/2 - .021)),
                .008, 'bumper-lip', lit=.10)
        bar(k, 'habWood', (.029, .055, width-.012), (s * 1.041, pad+.605, z), .006, 'cap', swap=True)
        for dz in (-.206, .206):
            fastener(k, (s * 1.026, pad+.605, z+dz), n, .009, 'metal')
    # Close the raw edge of the habitation bulkhead with the same section.
    bar(k, 'habFrame', (.092, 2.95, .196), (s * 1.058, 1.475, -3.083), .012, 'stair-end-frame', lit=.12)
    bar(k, 'trim', (.018, 2.80, .024), (s * 1.010, 1.475, -3.128), .006, 'frame-bead')
    # The area above the lower pad reads from the habitation end.
    grille(k, (s * 1.063, 2.789, -3.66), n, UP, .384, .169, 7, 'habSteel')
    placard(k, 'FLIGHT DECK', (s * 1.061, 2.578, -3.66), n, UP, .034, .475, ink='lampGuide')
    for end in (-1, 1):
        foot = Vector((s * 1.02, 2.593 + end * .365, -4.691))
        k.rev('metalDark', [(.058, .0), (.058, .019), (.046, .027), (.034, .030),
                            (.034, .094), (.021, .110), (0, .113)], foot, n, 20, 'grab-anchor')
        p = foot + n * .085
        k.rev('metal', [(.024, 0), (.028, .036), (.025, .097), (.023, .11)],
              p, UP * -end, 20, 'grab-return')
    # Moulded rubber with raised rings, matching the sloping rail. Orange is
    # kept to a narrow band at each end.
    grab = (s * .935, 2.593, -4.691)
    profile = [(.021, -.262), (.0245, -.250)]
    for i in range(17):
        h = -.216 + i * .027
        profile += [(.0245, h - .0075), (.0268, h - .0045), (.0268, h + .0045), (.0245, h + .0075)]
    k.rev('rubber', profile + [(.0245, .250), (.021, .262)], grab, UP, 24, 'boarding-grip')
    for end in (-1, 1):
        for key, a, b, r in (('paintYellow', .238, .251, .0275), ('metal', .254, .288, .0290)):
            k.rev(key, [(.020, a), (r, a + .003), (r, b - .003), (.020, b)], grab, UP * end, 24, 'grip-band')
    rail(k, s)


def skirt(k, s):
    # A folded cover from the treads to the wall. It hides the structural
    # stringer and stays just under the step lights.
    out = Vector((0, 1, SLOPE)).normalized()
    fall = Vector((0, -SLOPE, 1)).normalized()
    rot = Matrix(((1, 0, 0), out, fall)).transposed()
    mid = Vector((0, SLOPE * .71 + .07, -4.05))
    side = Vector((s, 0, 0))
    bar(k, 'habFrame', (.250, .050, 1.925), mid + side * .930 - out * .025, .008, 'stair-skirt', rot, lit=.10)
    bar(k, 'habSteel', (.016, .064, 1.920), mid + side * .812 - out * .026, .004, 'skirt-edge', rot, lit=.16)
    for i in (-2, -1, 0, 1, 2):
        fastener(k, mid + side * .848 + fall * (i * .43), out, .009, 'metal')


def flight_bulkhead(k, s):
    # Facing the swivel chair. A pair of demountable ventilator packs with
    # a shared header and separate filter access, captured at the inboard edge.
    x = s * 1.70
    bar(k, 'habFrame', (1.016, 1.674, .087), (x, 2.20, -4.996), .026, 'plenum', lit=.14)
    bar(k, 'rubber', (.911, 1.555, .026), (x, 2.20, -5.041), .011, 'plenum-seal')
    for y, h in ((1.928, .932), (2.687, .544)):
        panel(k, 'panelGrey', (x, y, -5.094), FWD, UP, .87, h, step=.079,
              chamfer=.013, depth=.056, name='filter-door', press=(.056, .014))
        for dx in (-.398, .398):
            for dy in (-1, 1):
                fastener(k, (x + dx, y + dy * (h / 2 - .036), -5.095), FWD, .012, 'metal')
    grille(k, (x, 2.687, -5.081), FWD, UP, .685, .361, 13, 'metalDark', depth=.042)
    for dx in (-.166, .166):
        bar(k, 'trim', (.014, .388, .012), (x + dx, 2.687, -5.13), .003, 'grille-stay')
    bar(k, 'panelDark', (.718, .153, .022), (x, 2.232, -5.093), .008, 'filter-badge')
    k.label('AIR   /   01' if s < 0 else 'AIR   /   02', .043, (x+.123, 2.209, -5.104),
            (-1, 0, 0), UP, 'decalLight')
    for i in range(3):
        bar(k, 'btnGreen' if i == 0 else 'metalDark', (.044, .014, .006),
            (x-.148-i*.059, 2.23, -5.106), .002, 'air-status')
    placard(k, 'CABIN AIR    /    FILTER', (x, 1.683, -5.082), FWD, UP, .017, .40)
    for dy in (1.67, 2.121):
        bar(k, 'trim', (.088, .088, .024), (x-s*.326, dy, -5.1), .008, 'cam-lock')
        fastener(k, (x-s*.326, dy, -5.112), FWD, .026, 'metal')
        k.rev('metal', [(.016, -.087), (.016, .087)], (x+s*.43, dy, -5.097), UP, 12, 'hinge')
    k.tube('metal', [(x, 1.86, -5.08), (x, 1.86, -5.14), (x, 1.902, -5.163),
                     (x, 2.041, -5.163), (x, 2.083, -5.14), (x, 2.083, -5.08)], .012, 16, 'filter-pull')
    # Recessed down-light at the lintel and a continuous inner door seal.
    bar(k, 'habFrame', (.953, .102, .219), (x, 3.098, -5.059), .018, 'brow')
    bar(k, 'lampWarm', (.711, .012, .029), (x, 3.046, -5.141), .004, 'brow-light')
    lamp_strip((x, 3.012, -5.161), 2.2, WARM, .048, .66, along=(1, 0, 0))
    bar(k, 'rubber', (.059, 2.26, .084), (s * 1.151, 2.178, -4.98), .013, 'jamb-seal')
    for y in (1.32, 2.11, 3.09):
        bar(k, 'trim', (.104, .118, .058), (s * 1.120, y, -5.001), .012, 'jamb-clamp')
        for h in (-.034, .034):
            fastener(k, (s * 1.120, y+h, -5.030), FWD, .013, 'metal')


def build(k):
    ceiling(k)
    for s in (-1, 1):
        lining(k, s)
        skirt(k, s)
