"""The cabin itself: walls, window with its shade, doors, floor, ceiling.

Walls are sheets on battens: thin panels, joints of four to six millimetres that are
really open, a dark plinth set back under them and a shadow gap under the ceiling.
Whatever slides goes into a space that is there.
"""
from fittings import BONE, leaf
from joinery import *

U0, W0, U1, W1 = CABIN
H = CABIN_H
PLINTH, RAIL, HEAD = .075, .985, 2.345     # heights where the panels change
CANOPY = (U0, 5.42, 5.20, W1)              # the lowered ceiling over the bed
CANOPY_Y = 2.24
JOINT = .005


def build(k):
    k.group = 'Cabin'
    floor(k)
    window_wall(k)
    shade(k)
    left_wall(k)
    door_wall(k)
    right_wall(k)
    ceiling(k)
    canopy(k)


def panels(k, cells, z=0.0, fin='panel', col=CHALK, depth=.018, bevel=.002, grain='y', holes=None):
    """Sheets edge to edge with an open joint between them."""
    with k.along(grain):
        for i, c in enumerate(cells):
            o = c if len(c) != 4 or not np.isscalar(c[0]) else rect(*c)
            tone = col[i % len(col)] if isinstance(col, list) else col
            k.plate(offset(o, JOINT / 2), z, depth, fin, tone, bevel, (holes or {}).get(i, ()), edge=(fin, tuple(v * .8 for v in tone)))


def plinth(k, x0, x1, z=0.0):
    k.sheet(rect(x0, 0, x1, PLINTH + .01), z - .030, 'dark', UMBER)
    k.box((x0, PLINTH + .002, z - .030), (x1, PLINTH + .004, z), 'dark', UMBER, only=['-y'])


def gap(k, x0, x1, z=0.0):
    """The shadow gap under the ceiling."""
    k.sheet(rect(x0, HEAD - .02, x1, H + .02), z - .034, 'dark', UMBER)


def floor(k):
    """Oiled boards with an open V between them, laid along the ring."""
    wide, long, y = .148, 1.62, 0.0
    rows = math.ceil((W1 - 2.52) / wide)
    with k.level(y), k.along('x'):
        k.sheet(rect(U0 - .06, 2.40, U1 + .06, W1 + .06), -.004, 'dark', tuple(c * .4 for c in UMBER))
        for r in range(rows):
            y0 = W1 + .03 - (r + 1) * wide
            x = U0 - .05 - (r * .618 % 1) * long
            while x < U1 + .05:
                a, b = max(x, U0 - .05), min(x + long, U1 + .05)
                x += long
                if b - a < .02:
                    continue
                if y0 + wide < W0 - .04:                       # only what lies in the doorway
                    a, b = max(a, CABIN_DOOR[0] - .56), min(b, CABIN_DOOR[0] + .56)
                    if b - a < .02:
                        continue
                shade_ = .88 + .24 * k.rng.random()
                k.plate(offset(rect(a, y0, b, y0 + wide), .0011), 0, .004, 'wood', tuple(c * shade_ for c in OAK), .0013, steps=1)


# ---------------------------------------------------------------- the window

def window_wall(k):
    x0, y0, x1, y1 = WINDOW
    hole = rounded(x0, y0, x1, y1, WINDOW_R, 10)
    with k.ahead(W1):
        # one sheet carries the window; the seams run on from its corners
        lo, hi = RAIL - .115, HEAD
        k.plate(offset(rect(U0, lo, U1, hi), JOINT / 2), 0, .020, 'panel', CHALK, .002, [offset(hole, -.030)])
        cut_ = [U0, 5.20, 6.66, U1]
        panels(k, [(a, PLINTH, b, lo) for a, b in zip(cut_, cut_[1:])], col=SHELL)
        plinth(k, U0, U1)
        gap(k, U0, U1)
        k.sheet(rect(U0, 0, U1, H), -.021, 'dark', UMBER, [offset(hole, -.034)])
        # a walnut lining, bent round the corners, then the slot of the shade, then the dark frame of the glass
        ring(k, hole, [(-.030, -.004), (-.030, .009), (-.0285, .0115), (-.026, .0125), (.000, .0125), (.0022, .0118), (.003, .009), (.003, -.112), (.0015, -.114), (-.004, -.114)], 'wood', WALNUT)
        ring(k, hole, [(-.052, -.114), (-.052, -.118)], 'dark', INK)
        wide = rect(x0 - .052, y0 - .024, x1 + .052, y1 + .034)
        k.sheet(offset(wide, -.05), -.114, 'void', INK, [offset(hole, .002)][:0] or [hole])
        k.sheet(offset(wide, -.05), -.170, 'void', INK, [offset(hole, -.004)])
        ring(k, hole, [(-.004, -.166), (.006, -.166), (.009, -.169), (.009, -.205), (.020, -.216), (.020, -.262)], 'dark', GRAPHITE)
        ring(k, hole, [(.020, -.262), (.034, -.262), (.037, -.266), (.037, -.292)], 'seal', RUBBER)
        k.sheet(offset(hole, .030), -.290, 'glass', (.02, .028, .03))
        ring(k, hole, [(.037, -.300), (.037, -.400), (.012, -.418), (.012, -.440)], 'dark', GRAPHITE)
        k.sheet(offset(hole, .030), -.402, 'glass', (.02, .028, .03))
        # screws of the frame of the glass
        for x in np.linspace(x0 + .3, x1 - .3, 9):
            for y, s in ((y0 + .0155, 1), (y1 - .0155, -1)):
                with k.frame((x, y - s * .0055, -.19), (1, 0, 0), (0, 0, -s)):
                    k.screw(0, 0, 0, .0045)
        # the switch of the shade, between bed and desk
        with k.at(5.20, .905, .0):
            switch(k)
    k.anchor('shade.switch', at=k_at(5.20, .905, W1 - .01), look=(0, 0, 1))


def k_at(u, y, w):
    return (u, y, -w)


def switch(k):
    o = rounded(-.034, -.040, .034, .040, .010)
    k.plate(o, .0065, .0065, 'dark', GRAPHITE, .0018)
    k.plate(rounded(-.024, -.030, .024, .030, .006), .0080, .002, 'gloss', INK, .0006)
    k.picture(-.020, -.020, .020, .020, .00825, page('shade'), gain=.7)


def ring(k, hole, rows, fin, col):
    """Sweep a section round an opening. Rows are (inwards, height), from the outer edge inwards."""
    with k.whole(), k.along('z'):
        n = len(hole)
        loops = [offset(hole, d) if d else hole for d, _ in rows]
        pts = [(x, y, z) for loop, (_, z) in zip(loops, rows) for x, y in loop]
        # along the ring and across it, so that veneer runs round the corner
        run = [0.0]
        for i in range(n):
            run.append(run[-1] + math.dist(hole[i], hole[(i + 1) % n]))
        across = [0.0]
        for (d0, z0), (d1, z1) in zip(rows, rows[1:]):
            across.append(across[-1] + math.dist((d0, z0), (d1, z1)))
        faces, uv = [], []
        for r in range(len(rows) - 1):
            for i in range(n):
                j = (i + 1) % n
                faces.append((r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i))
                uv += [(run[i], across[r]), (run[i + 1], across[r]), (run[i + 1], across[r + 1]), (run[i], across[r + 1])]
        k.mesh(pts, faces, fin, col, uv)


def shade(k):
    """One board with a felt face, a rail along its foot and a lip to pull it by."""
    x0, y0, x1, y1 = WINDOW
    with k.into('Shade'), k.ahead(6.74):
        a, b, lo, hi = x0 - .040, x1 + .040, y0 + SHADE_GAP, y1 + .030
        # (the board goes down into the rail: daylight would show between them as a row of bright specks)
        with k.along('x'):
            k.plate(rect(a, lo + .040, b, hi), .008, .016, 'felt', FELT, .003, back=True)
        for y in np.linspace(lo + .052, hi, 5)[1:-1]:
            k.sheet(rect(a, y - .0015, b, y + .0015), .0081, 'dark', UMBER)
        k.slab((a, lo + .006, -.0105), (b, lo + .050, .0105), 'dark', UMBER, .003, 3)
        k.slab((a, lo, -.006), (b, lo + .007, .006), 'seal', RUBBER, .0025)
        m = (x0 + x1) / 2
        k.section([(lo + .022, .010), (lo + .020, .019), (lo + .023, .0215), (lo + .030, .0215), (lo + .032, .019), (lo + .032, .010)], m - .11, m + .11, 'brass', BRASS)


# ---------------------------------------------------------------- walls

def left_wall(k):
    c, half, head = BATH
    with k.leftward(U0):
        a, b = c - half, c + half
        frame = .034
        cells = [(W0, PLINTH, 3.38, RAIL), (3.38, PLINTH, a - frame, RAIL), (b + frame, PLINTH, 5.44, RAIL)]
        panels(k, cells, col=SHELL)
        panels(k, [(W0, RAIL, 3.38, HEAD), (3.38, RAIL, a - frame, HEAD), (b + frame, RAIL, 5.44, HEAD)], col=CHALK)
        panels(k, [(a - frame, head + frame, b + frame, HEAD)], col=CHALK)
        plinth(k, W0, a - frame); plinth(k, b + frame, W1)
        gap(k, W0, 5.44)
        k.sheet(rect(W0, 0, W1, H), -.0205, 'dark', UMBER, [rect(a - .002, 0, b + .002, head + .002), rect(5.52, .95, 6.10, 1.36)])
        bath_door(k, c, half, head, frame)


def bath_door(k, c, half, head, frame):
    a, b = c - half, c + half
    # frame: an angle of dark metal, its rebate and a seal
    prof = [(frame, -.018), (frame, .003), (frame - .002, .005), (.003, .005), (.001, .003), (.001, -.026), (-.010, -.026), (-.010, -.030)]
    for s in (1, -1):
        rows = [[(c + s * (half + d), y, z) for d, z in prof] for y in (0, head)]
        up = [[(c + s * (half + d), head + d, z) for d, z in prof]]
        n = len(prof)
        pts = [*rows[0], *up[0]]
        faces = [(i, n + i, n + i + 1, i + 1) if s > 0 else (i + 1, n + i + 1, n + i, i) for i in range(n - 1)]
        k.mesh(pts, faces, 'dark', UMBER)
    pts = [(a - d, head + d, z) for d, z in prof] + [(b + d, head + d, z) for d, z in prof]
    n = len(prof)
    k.mesh(pts, [(i + 1, n + i + 1, n + i, i) for i in range(n - 1)], 'dark', UMBER)
    k.sheet(rect(a - .02, 0, b + .02, head + .02), -.0745, 'void', INK)
    k.box((a - .01, 0, -.074), (b + .01, .004, .004), 'alloy', GUN, only=['+y', '+z'])
    # the leaf: a veneered board with a flush pull and a vent along its foot
    leaf = rect(a + .0035, .008, b - .0035, head - .0035)
    pull, vent = rounded(a + .066, .94, a + .094, 1.16, .0139, 8), rounded(c - .22, .088, c + .22, .124, .017, 7)
    with k.along('y'):
        k.plate(leaf, -.026, .040, 'wood', WALNUT, .0018, [pull, vent])
    k.finger(a + .066, .94, a + .094, 1.16, -.026, .018)
    k.band(vent, vent, -.028, -.050, 'dark', UMBER); k.sheet(vent, -.050, 'void', INK)
    for i in range(3):
        y = .096 + i * .010
        k.quad((c - .222, y, -.046), (c + .222, y, -.046), (c + .222, y + .0065, -.030), (c - .222, y + .0065, -.030), 'dark', GRAPHITE)
    k.plate(rounded(a + .058, 1.215, a + .102, 1.259, .008), -.0245, .0015, 'gloss', INK, .0005)
    k.picture(a + .064, 1.221, a + .096, 1.253, -.0243, page('bath'), gain=.35)


def door_wall(k):
    """The wall to the corridor. The door runs in it, so it is two skins with a space between."""
    c, half, head = CABIN_DOOR
    a, b = -(c + half), -(c - half)                # X = -u
    frame = .030
    with k.behind(W0):
        lo, mid = BENCH_TOP + .03, 1.62
        cells = [(-U1, PLINTH, -7.98, HEAD), (-7.98, PLINTH, -6.56, lo), (-6.56, PLINTH, -5.14, lo), (-5.14, PLINTH, a - frame, HEAD), (b + frame, PLINTH, -U0, HEAD)]
        panels(k, cells, col=[SHELL, SHELL, SHELL, SHELL, SHELL], grain='y')
        # the wall of pictures is felt on a board: things are pinned to it
        with k.along('x'):
            k.plate(offset(rect(-7.98, lo, -5.14, HEAD), JOINT / 2), .004, .022, 'felt', FELT, .004)
        panels(k, [(a - frame, head + frame, b + frame, HEAD)], col=CHALK)
        plinth(k, -U1, a - frame); plinth(k, b + frame, -U0)
        gap(k, -U1, -U0)
        k.sheet(rect(-U1, 0, -U0, H), -.0215, 'dark', UMBER, [rect(a, 0, b, head)])
        # lining of the opening: walnut inside, dark outside, a slot on the left where the door comes out of the wall
        t = .018
        for zone, z0, z1, z2, fin, col in (('Cabin', -.150, -.118, .010, 'wood', WALNUT), ('Hall', -.302, -.302, -.182, 'dark', GRAPHITE)):
            near = (-.150, .010) if zone == 'Cabin' else (-.240, -.1505)
            with k.into(zone):
                k.slab((b, 0, near[0]), (b + t, head + t, near[1]), fin, col, .002, skip=('-y',))
                with k.along('x'):
                    k.slab((a - t, head, near[0]), (b, head + t, near[1]), fin, col, .002)
                k.slab((a - t, 0, z1), (a, head, z2), fin, col, .002, skip=('-y',))
        # what one sees down the slot: brushes, then the dark of the wall
        for z in (-.182, -.118):
            s = 1 if z < -.15 else -1
            k.box((a - .012, 0, z), (a - .004, head, z + s * .0045), 'felt', INK)
        k.box((a - 1.02, 0, -.258), (a - 1.015, head, -.042), 'void', INK)
        k.box((a - 1.02, 0, -.2585), (a - .01, head + .06, -.258), 'dark', INK)
        k.box((a - 1.02, 0, -.042), (a - .01, head + .06, -.0415), 'dark', INK)
        # it shuts against a rubber channel
        k.slab((b - .012, 0, -.180), (b, head, -.120), 'seal', RUBBER, .003)
        # track over the door
        k.box((a, head - .0005, -.180), (b, head, -.120), 'void', INK, only=['-y'])
        k.box((a, 0, -.153), (b, .0035, -.147), 'steel', STEEL, only=['+y', '-z', '+z'])
        # light switch beside the door
        with k.at(b + .16, 1.12, 0):
            k.plate(rounded(-.036, -.036, .036, .036, .010), .006, .006, 'dark', GRAPHITE, .0018)
            for y in (-.0165, .0165):
                k.plate(rounded(-.027, y - .0135, .027, y + .0135, .005), .0085, .004, 'panel', CHALK, .0012)
                k.sheet(circle(.019, y, .0014, 10), .0087, 'signal', tuple(v * .5 for v in WARM))
    cabin_door(k)
    k.anchor('door.inside', at=k_at(c, 1.0, W0), look=(0, 0, -1))


def cabin_door(k):
    """The leaf: veneer inside, satin composite outside, a gasket at the leading edge."""
    c, half, head = CABIN_DOOR
    t = .022
    for node in ('CabinDoor', 'CabinDoorOut'):
        a, b = -half - .020, half + .004
        for face, fin, col, frame in ((('in', 'wood', WALNUT, k.behind),) if node == 'CabinDoor' else (('out', 'panel', FROST, k.ahead),)):
            with k.into(node), frame(2.55, u=c):
                x0, x1 = (-b, -a) if face == 'in' else (a, b)
                if face == 'in':
                    x0, x1 = -half - .020, half - .012
                else:
                    x0, x1 = -(half - .012), half + .020
                lead = x1 if face == 'in' else x0          # the edge that shuts
                if face == 'out':
                    leaf(k, x0, x1, .010, head - .006, t, lead, BONE, '214')
                    continue
                s = 1 if face == 'in' else -1
                px = lead - s * .085
                pull = rounded(px - .016, .93, px + .016, 1.19, .0159, 8)
                with k.along('y'):
                    k.plate(rect(x0, .010, x1, head - .006), t, .004, fin, col, .0015, [pull], skip=True)
                k.finger(px - .016, .93, px + .016, 1.19, t, .016, col=UMBER if face == 'in' else INK, lip=GUN)
                k.plate(rect(x0 + .004, .016, x1 - .004, .11), t + .0012, .0012, 'alloy', GUN, .0005)
        if node == 'CabinDoorOut':
            continue
        with k.into(node), k.ahead(2.55, u=c):
            x0, x1 = -(half - .012), half + .020
            k.box((x0, .010, -t + .0015), (x1, head - .006, t - .0015), 'alloy', GUN, only=['+x', '+y', '-y'])
            k.slab((x0 - .008, .010, -t + .006), (x0 + .002, head - .006, t - .006), 'seal', RUBBER, .003)
            for s in (-1, 1):
                k.box((x0, .010, s * (t - .0015)), (x0 + .001, head - .006, s * (t - .008)), 'alloy', ALLOY, only=['-x'])


def right_wall(k):
    with k.rightward(U1):
        a, b, c, d = -W1, -SHELF[3], -SHELF[1], -W0
        panels(k, [(a, PLINTH, b, RAIL), (c, PLINTH, d, HEAD)], col=[SHELL, SHELL])
        panels(k, [(a, RAIL, b, HEAD)], col=CHALK)
        plinth(k, a, b); plinth(k, c, d)
        gap(k, a, d)
        k.sheet(rect(a, 0, d, H), -.0205, 'dark', UMBER)
        # a breather for the plenum behind the shelves
        slotted(k, -W1 + .12, .30, -W1 + .42, .42, 0)


def slotted(k, x0, y0, x1, y1, z, n=5, col=UMBER):
    """An air grille of round-ended slots, milled into a thin plate."""
    h = (y1 - y0) / n
    holes = [slot(x0 + h * .5, x1 - h * .5, y0 + h * (i + .5), h * .26, 6) for i in range(n)]
    o = rounded(x0 - .012, y0 - .008, x1 + .012, y1 + .008, .010)
    k.plate(o, z + .0022, .0022, 'dark', col, .0008, holes, steps=1)
    k.sheet(offset(o, .002), z + .0002, 'void', INK)


# ---------------------------------------------------------------- overhead

LAMP = (4.62, 3.94, 6.82, 4.40)            # u0, w0, u1, w1 of the ceiling light


def ceiling(k):
    with k.under(H):
        # X = u, Y = -w
        u0, w0, u1, w1 = LAMP
        edge = CANOPY[1]
        frame = rounded(u0 - .02, -w1 - .02, u1 + .02, -w0 + .02, .05, 6)
        lines = [U0, 4.30, 5.72, 7.14, U1]
        whole = rect(lines[1] + JOINT / 2, -edge + .06, lines[3] - JOINT / 2, -W0)
        k.plate(whole, 0, .014, 'panel', CHALK, .002, [frame])
        panels(k, [(lines[0], -edge + .06, lines[1], -W0), (lines[3], -edge + .06, lines[4], -W0)], depth=.014)
        panels(k, [(CANOPY[2] + .02, -W1, 7.14, -edge + .06), (7.14, -W1, U1, -edge + .06)], depth=.014)
        k.sheet(rect(U0, -W1, U1, -W0 + .3), -.016, 'dark', UMBER, [offset(frame, -.004)])
        # the light: a deep tray with a pale splay and a diffuser that is not flat white from edge to edge
        inner = offset(frame, .055)
        k.band(frame, inner, 0, -.052, 'panel', CHALK)
        with k.lit('Cabin.ceiling'):
            k.sheet(inner, -.052, 'lamp', tuple(c * .85 for c in DAY))
            k.lamp(((u0 + u1) / 2, -(w0 + w1) / 2, -.046), (0, 0, 1), DAY, 17, u1 - u0 - .12, w1 - w0 - .12, 165)
        # smoke sensor and two air slots
        k.turned((7.62, -4.1, 0), [(.036, 0), (.036, .004), (.033, .007), (.020, .008), (.018, .012), (.012, .015), (0, .0155)], 'plastic', CHALK, 36, (0, 0, 1))
        for y in (-3.05,):
            for x in (5.10, 5.72, 6.34):
                o = slot(x - .24, x + .24, y, .007, 6)
                k.band(o, o, .0008, -.0005, 'dark', UMBER); k.sheet(o, .0006, 'void', INK)


def canopy(k):
    """Lowered ceiling over the bed: battens on dark felt. It is the first thing one sees."""
    a, w0, b, w1 = CANOPY
    y = CANOPY_Y
    with k.under(y):
        n, pitch = 14, (w1 - w0 - .05) / 14
        # (the felt in strips, one to a gap, with its rows along the battens: one sheet would take light in
        # some gaps and shade under some battens, and show it as a pattern of squares)
        flanks = [-w1 - .004, *(-w0 - .040 - pitch * (i + .5) + s * .0145 for i in reversed(range(n)) for s in (-1, 1)), -w0 + .004]
        for lo, hi in zip(flanks[::2], flanks[1::2]):
            rows = [lo - .004, lo + .007, (lo + hi) / 2, hi - .007, hi + .004]
            for y0, y1 in zip(rows, rows[1:]):
                k.sheet(rect(a, y0, b, y1), -.026, 'felt', tuple(c * .30 for c in FELT))
        with k.along('x'):
            for i in range(n):
                w = w0 + .040 + pitch * (i + .5)
                if i == 6:                       # the slot of the air stands in for one
                    continue
                k.slab((a + .012, -w - .0145, -.024), (b - .030, -w + .0145, .0), 'wood', tuple(c * (.92 + .16 * k.rng.random()) for c in WALNUT), .0022)
        # linear air slot with two blades and a small spot at each end
        w = w0 + .040 + pitch * 6.5
        box = rect(a + .012, -w - .0145, b - .030, -w + .0145)
        k.plate(box, -.004, .020, 'dark', UMBER, .0015, [rect(a + .30, -w - .0085, b - .33, -w + .0085)])
        k.sheet(rect(a + .28, -w - .010, b - .31, -w + .010), -.024, 'void', INK)
        for s in (-1, 1):
            k.box((a + .30, -w + s * .0032 - .0008, -.022), (b - .33, -w + s * .0032 + .0008, -.006), 'alloy', GUN, only=['+y', '-y', '+z'])
        for x in (a + .16, b - .18):
            k.turned((x, -w, -.004), [(.0125, 0), (.0125, .0010), (.0112, .0018), (.0098, .0010), (.0085, -.006), (0, -.006)], 'alloy', GUN, 28, (0, 0, 1))
        # fascia towards the room, with the cove behind its upper edge
    with k.behind(w0):
        x0, x1 = -b, -a
        with k.along('x'):
            k.slab((x0, y - .006, -.022), (x1, y + .092, 0), 'wood', WALNUT, .002)
    with k.rightward(b):
        with k.along('x'):
            k.slab((-w1, y - .006, 0), (-w0 + .0, y + .092, .022), 'wood', WALNUT, .002)
    # upper side of the canopy: a pale tray that throws the light at the ceiling
    with k.level(y + .055):
        k.sheet(rect(a, w0 + .02, b + .0, w1), 0, 'panel', CHALK)
        with k.lit('Cabin.ceiling'):
            k.strip(a + .05, w0 + .052, b - .06, w0 + .064, .003, WARM, .5)
            k.lamp(((a + b) / 2, w0 + .058, .006), (0, -.25, 1), WARM, 3.4, b - a - .12, .012, 160)
            k.strip(b - .045, w0 + .07, b - .033, w1 - .06, .003, WARM, .5)
            k.lamp((b - .039, (w0 + w1) / 2, .006), (.25, 0, 1), WARM, 1.6, .012, w1 - w0 - .14, 160)
