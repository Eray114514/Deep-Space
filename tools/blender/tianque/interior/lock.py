"""The two lock columns of the pressure gate.

The gate is a pair of sliding leaves, open and run back into the wall. Each
column is the frame a leaf passes through, so its side shows the machine from
the stores to the passage: front frame, leaf slot with the edge of the parked
leaf, inner frame. Three lock stations cross all of it at the same heights. At
a station a steel bolt lies drawn back in its housing in the front frame. To
hold the leaf it runs across the slot, in front of the notch between the teeth
of the leaf, and into the keeper in the inner frame.

The front is a cover plate on a graphite frame, with one control bay at hand
height. The drive electronics sit behind the hood above, which leans out over
the cover and lights it from under its lower edge, like the door header of the
ship.

Sides are drawn in the frame of `face_right`: X = w, Y = y, Z = towards the
middle of the gate. Fronts are drawn at w = FRONT: X = u, Y = y.
"""
import json

from forge import *

TOP = 6.10                          # the head of the gate starts here
ATLAS = json.loads((HERE / 'screens.json').read_text())

# ---- side: sections along w. The numbers of the head in gate.py.
SLOT0, SLOT1 = 2.02, 2.28           # slot the leaf runs in
INNER = (1.17, 1.90)                # plate zone of the inner frame
OUTER = (2.40, 2.98)                # plate zone of the front frame
LEAF0, LEAF1 = 2.045, 2.255         # the leaf in its slot
LEAF = -.070                        # its leading edge, behind the clear opening

# ---- lock stations
STATIONS = (1.30, 3.12, 4.94)       # height of the bolts
HOUSE = .29                         # half height of the housings
STEP = .07                          # 45 degree step at the far end of their joints
BOLT_Y, BOLT_Z0, BOLT_Z1 = .074, -.128, -.014
NOSE, TAIL = 2.222, 2.690           # bolt drawn back, w of both ends
CHANNEL = 2.775                     # end of the bolt's channel
KEEP = 1.845                        # bottom of the keeper
TEETH = (.155, .275)                # teeth above and below the notch
NOTCH = .096                        # half height of the notch in the leaf
BAR = .372                          # half length of the toothed bar

# ---- front: u and y
U0, U1 = OPEN_U + .172, RING_U - .046   # cover plates; the corner belongs to the flank
KICK = .15
COVER0, COVER1 = .815, 4.235        # main cover
SEAM = [(6.31, 0), (6.31, 2.12), (6.13, 2.30), (6.13, TOP)]   # joint between cover and edge strip
HOOD = 4.300                        # lower edge of the hood
LEAN = .240                         # how far it stands out there
BAY = (5.15, 1.075, 5.93, 1.725)    # control bay
PULL = (5.44, .690, 5.64, .730)     # finger slot of the service cover
TILT = 9                            # degrees the console leans back
SIGHT = (4.99, 2.36, 5.98, 3.94)     # opening in the main cover: the drive of the bolts
GAP = .014                          # half a joint: it has to show from the far end of the stores


def build(k):
    with k.gate():
        for side in (None, 'x'):
            with k.at(mirror=side):
                mark = 'L' if side else 'R'
                with k.face_right(OPEN_U):
                    frames(k)
                    leaf(k, side is not None)
                    for i, y in enumerate(STATIONS):
                        with k.at(y=y):
                            housing(k, '%s%d' % (mark, i + 1))
                            keeper(k, '%s%d' % (mark, i + 1))
                with k.at(z=FRONT):
                    front(k, mark)
                    hood(k)
                    console(k)
                flank(k)


# ---- helpers

def run(k, rows, y0, y1, fins, cols):
    """Upright section through (w, z) rows, from y0 to y1. Without y1 it goes
    up to the head, whose joint rises with the depth of the row."""
    top = [(TOP - z * .414) if y1 is None else y1 for _, z in rows]
    for i, ((a, za), (b, zb)) in enumerate(zip(rows, rows[1:])):
        f = fins[i] if isinstance(fins, list) else fins
        c = cols[i] if isinstance(cols, list) else cols
        if f:
            k.mesh([(a, y0, za), (b, y0, zb), (b, top[i + 1], zb), (a, top[i], za)], [(0, 1, 2, 3)], f, c)


def loft(k, stations, fin, col, caps=(True, True), end=None):
    """Solid through (x, section) stations; sections are (y, z), counter
    clockwise and of equal count. `col` may list one colour per side, `end` is
    the colour of the caps. Used for everything that is milled from a bar."""
    n = len(stations[0][1])
    tones = col if isinstance(col, list) else [col] * n
    pts = [(x, y, z) for x, sec in stations for y, z in sec]
    faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i)
             for j in range(len(stations) - 1) for i in range(n)]
    tones = tones * (len(stations) - 1)
    if caps[0]:
        faces.append(tuple(reversed(range(n))))
    if caps[1]:
        faces.append(tuple(range(len(pts) - n, len(pts))))
    k.mesh(pts, faces, fin, tones + [end or tones[0]] * (caps[0] + caps[1]))


def chamfered(y0, y1, z0, z1, c):
    """(y, z) section of a bar whose two outer edges are broken by c."""
    return [(y0, z0), (y1, z0), (y1, z1 - c), (y1 - c, z1), (y0 + c, z1), (y0, z1 - c)]


def bore(x, y, r=.017):
    """Outline of the counterbore of an anchor, to be left open in the plate."""
    return circle(x, y, r * 1.40, 28)


def anchor(k, x, y, z, r=.017):
    """Socket head bolt sunk in its counterbore: these carry the load."""
    d = z - .012
    k.sheet(bore(x, y, r), d, 'graphite', INK)
    k.lathe((x, y, d), (0, 0, 1), [(r, 0), (r, .0085), (r * .90, .0102), (r * .56, .0102), (r * .50, .0030)], 'steel', DARK_ALLOY, n=28)
    k.sheet(circle(x, y, r * .50, 28), d + .0030, 'void', INK)


# ---- side of the column

def between(x0, lo, x1, hi, far, under, over):
    """Outline of a plate between two stations. Its corners at the end away
    from the slot run on along the cut corners of the station under or over
    it; `far` tells that this is the right hand end."""
    p = [(x0, lo)]
    p += [(x1 - STEP, lo), (x1, lo - STEP)] if under else [(x1, lo)]
    p += [(x1, hi + STEP), (x1 - STEP, hi)] if over else [(x1, hi)]
    p += [(x0, hi)]
    return p if far else flipped(p, (x0 + x1) / 2)


def frames(k):
    """Everything on the side that runs through from the floor to the head,
    and the plates between the lock stations."""
    s, t = SLOT0, SLOT1
    # inner frame: back edge, land behind the plates
    run(k, [(LOCK_BACK, -.05), (LOCK_BACK + .05, 0), (INNER[0], 0), (INNER[0], -.05)], 0, None, 'graphite', [SLATE, GRAPHITE, INK])
    # front frame: guide light and splay
    lamp = RIM
    run(k, [(OUTER[1], -.05), (OUTER[1], 0), (3.00, 0), (3.02, -.02), (3.08, -.02), (3.10, 0), (3.14, 0), (FRONT, -.16)], 0, None,
        ['graphite', 'graphite', 'graphite', 'lamp', 'graphite', 'graphite', 'graphite'], [INK, GRAPHITE, INK, lamp, INK, GRAPHITE, SLATE])
    k.light('area', (3.05, 3.05, .004), (0, 0, 1), ICE, 60, size=.05, size_y=5.9, spread=math.radians(170))
    # slot
    run(k, [(s, -.146), (s, -.42), (t, -.42), (t, -.146)], 0, None, ['graphite', 'void', 'graphite'], INK)
    # seal lands left and right of the slot, broken by the stations
    cuts = [0] + [y + d for y in STATIONS for d in (-HOUSE, HOUSE)] + [None]
    for y0, y1 in zip(cuts[::2], cuts[1::2]):
        run(k, [(s, 0), (s, -.146)], y0, y1, 'graphite', INK)
        run(k, [(t, -.146), (t, 0)], y0, y1, 'graphite', INK)
        run(k, [(INNER[1], -.05), (INNER[1], 0), (s - .09, 0), (s - .08, -.018), (s - .02, -.018), (s - .01, 0), (s, 0)], y0, y1,
            ['graphite', 'graphite', 'seal', 'seal', 'seal', 'graphite'], [INK, GRAPHITE, RUBBER, RUBBER, RUBBER, IRON])
        run(k, [(t, 0), (t + .01, 0), (t + .02, -.018), (t + .08, -.018), (t + .09, 0), (OUTER[0], 0), (OUTER[0], -.05)], y0, y1,
            ['graphite', 'seal', 'seal', 'seal', 'graphite', 'graphite'], [IRON, RUBBER, RUBBER, RUBBER, GRAPHITE, INK])
    for y in cuts[1:-1]:
        # closes the joints where the lands meet a station
        for a, b in ((INNER[1] - .02, s), (t, OUTER[0] + .02)):
            k.sheet(rect(a, y - .012, b, y + .012), -.052, 'graphite', INK)
    # kick plates, and plates between the stations over a dark backing
    for a, b, far in ((*INNER, 0), (*OUTER, 1)):
        k.box((a, 0, -.06), (b, .292, -.05), 'graphite', INK, only=['+z'])
        k.plate(rect(a + .006, .02, b - .006, .300), 0, .04, 'alloy', DARK_ALLOY, .006, edge=('graphite', INK))
        for x in (a + .06, b - .06):
            k.screw(x, .245, 0)
        spans = [(.312, STATIONS[0])] + list(zip(STATIONS, STATIONS[1:])) + [(STATIONS[2], TOP - .008)]
        for i, (lo, hi) in enumerate(spans):
            under, over = i > 0, i < 3                 # a station below, above
            lo += HOUSE + .006 if under else 0
            hi -= HOUSE + .006 if over else 0
            cell = between(a + .006, lo, b - .006, hi, far, under, over)
            k.sheet(offset(cell, -.014), -.05, 'graphite', INK)
            k.plate(cell, 0, .04, 'shell', SLATE, .007, edge=('graphite', INK))
            for x in (a + .055, b - .055):
                for y in (lo + .055, hi - .055):
                    k.screw(x, y, 0, .008)
    k.text('KEEP CLEAR OF LEAF', .026, 'print', GREY, x=INNER[1] - .055, y=STATIONS[0] + HOUSE + .13, z=0, align='r', spacing=1.06)


def leaf(k, female):
    """Leading edge of the parked leaf: a stepped land with two seals and a
    toothed bar at every station. The teeth of the two leaves are staggered."""
    a, b, z = LEAF0, LEAF1, LEAF
    rows = [(a, -.42), (a, z - .038), (a + .008, z - .030), (a + .040, z - .030), (a + .040, z - .005), (a + .055, z - .005),
            (a + .061, z + .008), (a + .075, z + .008), (a + .081, z - .005)]
    fins = ['graphite', 'alloy', 'alloy', 'alloy', 'alloy', 'seal', 'seal', 'seal']
    cols = [GRAPHITE, DARK_ALLOY, DARK_ALLOY, DARK_ALLOY, DARK_ALLOY, RUBBER, RUBBER, RUBBER]
    rows += [(a + b - w, d) for w, d in reversed(rows)]
    fins += ['alloy'] + fins[::-1]
    cols += [ALLOY] + cols[::-1]
    cuts = [0] + [y + d for y in STATIONS for d in (-BAR, BAR)] + [None]
    for y0, y1 in zip(cuts[::2], cuts[1::2]):
        run(k, rows, y0, y1, fins, cols)
    base = z - .062
    deep = base - .080
    for c in STATIONS:
        with k.at(y=c):
            for s in (-1, 1):
                # bed of the toothed bar, from the notch to its end
                lo, hi = sorted((s * NOTCH, s * BAR))
                run(k, [(a, -.42), (a, base - .006), (a + .006, base), (b - .006, base), (b, base - .006), (b, -.42)], lo, hi,
                    ['graphite', 'alloy', 'alloy', 'alloy', 'graphite'], [GRAPHITE, DARK_ALLOY, DARK_ALLOY, DARK_ALLOY, GRAPHITE])
                k.box((a, s * NOTCH, deep), (b, s * (NOTCH + .001), base - .0005), 'steel', ALLOY, only=['-y' if s > 0 else '+y'])
                # shoulder under the end of the seals
                k.box((a, s * BAR, base), (b, s * (BAR + .001), z - .006), 'graphite', GRAPHITE, only=['-y' if s > 0 else '+y'])
                for x in (a + .05, b - .05):
                    k.screw(x, s * (BAR - .022), base, .008)
                for i, d in enumerate(TEETH):
                    tooth(k, s * d, a + .012, b - .012, base, z + .022, .098 if (i == 0) != female else .082)
            # floor of the notch the bolt runs through
            run(k, [(a, -.42), (a, deep), (b, deep), (b, -.42)], -NOTCH, NOTCH, ['graphite', 'alloy', 'graphite'], [GRAPHITE, DARK_ALLOY, GRAPHITE])


def tooth(k, y, x0, x1, z0, z1, width):
    """One tooth: a trapezoid with broken edges, ground on its crest."""
    def sec(d, h):
        w, t, e = width / 2 - d, width / 2 - d - .010, .007
        return [(y - w, z0), (y + w, z0), (y + t, h - e), (y + t - e, h), (y - t + e, h), (y - t, h - e)]
    loft(k, [(x0, sec(.005, z1 - .007)), (x0 + .007, sec(0, z1)), (x1 - .007, sec(0, z1)), (x1, sec(.005, z1 - .007))], 'steel',
         [DARK_ALLOY, DARK_ALLOY, STEEL, ALLOY, STEEL, DARK_ALLOY])


def housing(k, name):
    """Lock drive in the front frame: a machined plate, flush with the frame,
    with the bolt lying in an open channel towards the slot."""
    h, z = HOUSE - .004, .004
    x0, x1 = SLOT1, OUTER[1] - .006
    g = BOLT_Y + .030                                   # half height of the channel
    c = STEP
    # The bolt's mouth is open to the slot; the keep plate lies in a rebate.
    r0, r1, rh = 2.318, 2.440, .150
    plate = [(x0, -h), (x1 - c, -h), (x1, -h + c), (x1, h - c), (x1 - c, h), (x0, h), (x0, g), (r0, g), (r0, rh), (r1, rh), (r1, g),
             (CHANNEL, g), (CHANNEL, -g), (r1, -g), (r1, -rh), (r0, -rh), (r0, -g), (x0, -g)]
    heads = [(x0 + .050, h - .055), (x0 + .050, -h + .055), (x1 - .095, h - .075), (x1 - .095, -h + .075)]
    k.plate(plate, z, .15, 'graphite', DARK_ALLOY, .004, [bore(*p) for p in heads])
    k.sheet(rect(x0, -rh, CHANNEL, rh), -.145, 'graphite', INK)
    # bronze ways either side of the bolt
    for s in (-1, 1):
        lo, hi = sorted((s * (BOLT_Y + .003), s * g))
        k.box((x0 + .003, lo, -.145), (CHANNEL - .03, hi, -.026), 'alloy', BRONZE, only=['+z', '-x', '+x', '+y' if s < 0 else '-y'])
        for x in (2.300, 2.475, 2.585, 2.695):
            k.screw(x, s * (BOLT_Y + .0165), -.026, .006)
    bolt(k)
    strap(k, r0 + .002, r1 - .002, rh - .002, z)
    # end switch and its lead
    k.cbox((TAIL + .010, -.066, -.100), (TAIL + .046, -.044, -.046), 'soft', GRAPHITE, .003)
    k.sheet(rect(TAIL + .022, -.058, TAIL + .034, -.052), -.0455, 'signal', GREEN)
    k.tube([(TAIL + .044, -.055, -.082), (TAIL + .066, -.055, -.082), (TAIL + .070, -.085, -.100), (CHANNEL + .004, -.090, -.100)], .0032, 'seal', RUBBER, n=8, bend=.010)
    # drive end: hand crank under a plug, state lamp
    x = (CHANNEL + x1) / 2 + .004
    k.lathe((x, 0, z), (0, 0, 1), [(.040, 0), (.040, .004), (.037, .006), (.029, .006), (.027, .001)], 'alloy', DARK_ALLOY, n=32)
    k.lathe((x, 0, z), (0, 0, 1), [(.027, .001), (.020, .001)], 'graphite', INK, n=32)
    k.sheet(circle(x, 0, .020, 6), z + .001, 'steel', ALLOY, [circle(x, 0, .011, 6)])
    k.sheet(circle(x, 0, .011, 6), z + .0004, 'void', INK)
    k.sheet(rect(x - .032, .094, x + .032, .108), z + .0006, 'gloss', INK)
    k.sheet(rect(x - .029, .097, x + .029, .105), z + .0012, 'signal', GREEN)
    k.text(name, .040, 'print', GREY, font='latin', align='c', x=x, y=.150, z=z)
    for p in heads:
        anchor(k, *p, z)


def bolt(k):
    """Rectangular shoot bolt with a keyway down its face. The nose is tapered
    to find the keeper; the tail hangs on a crosshead and the drive rod."""
    y, z0, z1 = BOLT_Y, BOLT_Z0, BOLT_Z1

    def sec(d, back, face, key=.007):
        w, c = y - d, .006
        return [(-w, z0 + back), (w, z0 + back), (w, face - c), (w - c, face), (.021, face), (.017, face - key), (-.017, face - key),
                (-.021, face), (-w + c, face), (-w, face - c)]
    loft(k, [(NOSE, sec(.018, .014, z1 - .016, 0)), (NOSE + .040, sec(0, 0, z1, 0)), (NOSE + .106, sec(0, 0, z1, 0)), (NOSE + .113, sec(0, 0, z1)),
             (TAIL - .086, sec(0, 0, z1)), (TAIL - .080, sec(.004, 0, z1 - .004, .003))], 'steel', STEEL)
    # crosshead, rod and gland
    zc = (z0 + z1) / 2
    loft(k, [(TAIL - .080, chamfered(-.046, .046, zc - .034, z1 - .010, .006)), (TAIL, chamfered(-.046, .046, zc - .034, z1 - .010, .006))], 'alloy', DARK_ALLOY)
    for s in (-1, 1):
        k.screw(TAIL - .040, s * .026, z1 - .010, .009)
    k.cyl((TAIL, 0, zc), (CHANNEL, 0, zc), .021, 'steel', STEEL, n=24, caps=(False, False))
    k.lathe((CHANNEL, 0, zc), (-1, 0, 0), [(.046, 0), (.046, .014), (.042, .018), (.030, .018), (.028, .026), (.021, .026)], 'alloy', DARK_ALLOY, n=28)


def strap(k, x0, x1, hy, z):
    """Keep plate that holds the bolt down at its mouth, with a sight slot
    over the index line of the bolt."""
    t = .002
    window = rect(x0 + .016, -.010, x1 - .016, .010)
    k.plate(rect(x0, -hy, x1, hy), z + t, .014, 'alloy', DARK_ALLOY, .003, [window])
    for y in (-hy + .024, hy - .024):
        for x in (x0 + .026, x1 - .026):
            k.screw(x, y, z + t, .009)
    n = 9
    for i in range(n):
        x = x0 + .020 + (x1 - x0 - .040) * i / (n - 1)
        k.sheet(rect(x - .0006, .0145, x + .0006, .0255 if i % 4 == 0 else .0205), z + t + .0006, 'print', WHITE)
    k.sheet(rect(x1 - .0215, -.010, x1 - .0195, .010), BOLT_Z1 - .0064, 'print', WHITE)


def keeper(k, name):
    """Strike in the inner frame, opposite the bolt."""
    h, z = HOUSE - .004, .004
    x0, x1 = INNER[0] + .006, SLOT0
    g = BOLT_Y + .014
    c = STEP
    heads = [(x0 + .095, h - .075), (x0 + .095, -h + .075), (KEEP - .100, h - .075), (KEEP - .100, -h + .075)]
    k.plate([(x0, -h + c), (x0 + c, -h), (x1, -h), (x1, -g - .003), (KEEP - .003, -g - .003), (KEEP - .003, g + .003), (x1, g + .003), (x1, h), (x0 + c, h), (x0, h - c)],
            z, .15, 'graphite', DARK_ALLOY, .004, [bore(*p) for p in heads])
    k.text('KEEPER  ' + name, .026, 'print', GREY, x=x0 + .075, y=-.013, z=z, spacing=1.05)
    k.sheet(rect(KEEP, -g, x1, g), -.145, 'steel', DARK_ALLOY)
    # stop pad and end switch at the bottom
    k.cbox((KEEP - .004, -.062, -.128), (KEEP + .012, .062, -.024), 'alloy', BRONZE, .004)
    k.lathe((KEEP + .012, 0, -.076), (1, 0, 0), [(.017, 0), (.017, .003), (.014, .004), (.011, .004), (.010, .001), (0, .001)], 'steel', STEEL, n=24)
    # hardened insert round the mouth
    q = .052
    k.plate([(KEEP - q, -g - q), (x1 - .004, -g - q), (x1 - .004, -g), (KEEP, -g), (KEEP, g), (x1 - .004, g), (x1 - .004, g + q), (KEEP - q, g + q)],
            z + .008, .150, 'steel', STEEL, .004)
    for x, y in ((KEEP - q / 2, -g - q / 2), (KEEP - q / 2, g + q / 2), (x1 - .050, -g - q / 2), (x1 - .050, g + q / 2)):
        k.screw(x, y, z + .008, .010)
    for p in heads:
        anchor(k, *p, z)


# ---- front of the column

def front(k, mark):
    # kick, set back
    k.box((OPEN_U + .15, 0, -.30), (RING_U - .03, KICK + .02, -.055), 'graphite', GRAPHITE, only=['+z'])
    k.sheet(rect(OPEN_U + .15, KICK, U1 + .006, TOP + .05), -.061, 'graphite', INK, [rect(*BAY), rect(*SIGHT)])
    # the tread plate and its edge run on to the foot of the splay
    with k.lying(0, 0, -FRONT):
        k.sheet([(OPEN_U + .06, -FRONT + .02), (U0, -FRONT + .02), (U0, -FRONT + .10), (OPEN_U + .06, -FRONT + .16)], 0, 'tread', DARK_ALLOY)
        k.box((OPEN_U + .06, -FRONT - .015, -.01), (U0, -FRONT + .055, .005), 'steel', ALLOY, only=['+z', '-y', '+y'])
    # service cover of the lock drive
    y0, y1 = KICK, COVER0 - 2 * GAP
    k.plate(rect(U0, y0, SEAM[0][0] - GAP, y1), 0, .055, 'shell', PANEL, .014, [offset(rect(*PULL), -.003)], edge=('graphite', INK))
    # main cover, in one piece
    x0, y0, x1, y1 = BAY
    bay = cut(x0, y0, x1, y1, .040)
    j = [(a - GAP, b) for a, b in SEAM[1:3]]
    sight = cut(*SIGHT, .12, '0011')
    k.plate([(U0, COVER0), (SEAM[0][0] - GAP, COVER0), j[0], j[1], (j[1][0], COVER1), (U0, COVER1)], 0, .055, 'shell', PALE, .014, [offset(bay, -.006), sight], edge=('graphite', INK))
    # edge strip
    works(k, sight)
    e = [(a + GAP, b) for a, b in SEAM[1:3]]
    k.plate([(e[0][0], KICK), (U1, KICK), (U1, COVER1), (e[1][0], COVER1), e[1], e[0]], 0, .055, 'shell', SLATE, .014, edge=('graphite', INK))
    for x, y in [(U0 + .065, COVER0 + .065), (SEAM[0][0] - .071, COVER0 + .065), (U0 + .065, 2.20), (SEAM[-1][0] - .085, 2.42), (U0 + .065, COVER1 - .065),
                 (SEAM[-1][0] - .085, COVER1 - .065), (U0 + .065, COVER0 - .077), (SEAM[0][0] - .071, COVER0 - .077)]:
        latch(k, x, y)
    k.text('LOCK DRIVE  /  SERVICE', .024, 'print', GRAPHITE, x=U0 + .110, y=COVER0 - .086, z=0, spacing=1.06)
    k.tray(rect(*PULL), 0, .030, 'graphite', INK, lip=.005, lipcol=DARK_ALLOY)
    k.text('A01', .070, 'print', GRAPHITE, font='latin', x=x0 + .004, y=y1 + .060, z=0)
    k.text('GATE LOCK  ' + mark, .034, 'print', GRAPHITE, font='light', x=x1 - .004, y=y1 + .061, z=0, align='r', spacing=1.06)


def works(k, outline):
    """Behind the opening of the main cover: the pump of the lock, the two
    accumulators that throw the bolts when the power fails, their lines."""
    x0, y0, x1, y1 = SIGHT
    k.band(outline, outline, -.02, -.30, 'graphite', IRON)
    k.sheet(outline, -.30, 'graphite', IRON)
    # frame on the cover, screwed down
    rim = offset(outline, -.055)
    k.plate(rim, .022, .022, 'graphite', IRON_PALE, .010, [offset(outline, .004)])
    for x, y in ((x0 - .027, y0 + .30), (x0 - .027, y1 - .30), (x1 + .027, y0 + .30), (x1 + .027, y1 - .30), (x0 + .30, y0 - .027), (x1 - .30, y0 - .027), (x0 + .30, y1 + .027), (x1 - .30, y1 + .027)):
        k.screw(x, y, .022, .013)
    # accumulators
    for x, foot in ((x0 + .21, 2.66), (x0 + .47, 2.66)):
        k.lathe((x, foot, -.15), (0, 1, 0), [(0, -.02), (.075, 0), (.095, .05), (.095, .80), (.075, .86), (.035, .89), (.035, .95), (0, .95)], 'graphite', IRON_PALE, n=28)
        k.cyl((x, foot + .60, -.15), (x, foot + .625, -.15), .0962, 'shell', OCHRE, n=28, caps=(False, False))
        for v in (.16, .66):
            k.cyl((x, foot + v, -.15), (x, foot + v + .035, -.15), .100, 'alloy', DARK_ALLOY, n=28)
        k.box((x - .11, foot + .14, -.30), (x + .11, foot + .22, -.17), 'graphite', IRON_PALE)
        k.box((x - .11, foot + .64, -.30), (x + .11, foot + .72, -.17), 'graphite', IRON_PALE)
        k.cyl((x, 3.58, -.15), (x, 3.74, -.15), .016, 'alloy', ALLOY, n=10)
        k.cyl((x, 2.45, -.15), (x, foot, -.15), .020, 'alloy', ALLOY, n=10)
    k.cbox((x0 + .10, 3.72, -.25), (x1 - .08, 3.82, -.07), 'graphite', IRON_PALE, .015)
    k.cbox((x0 + .06, 2.40, -.27), (x1 - .06, 2.52, -.05), 'graphite', IRON_PALE, .015)
    # pump and its motor
    x = x1 - .22
    k.cbox((x - .13, 2.55, -.28), (x + .13, 2.86, -.04), 'graphite', IRON_PALE, .025)
    k.lathe((x, 2.86, -.15), (0, 1, 0), [(.105, 0), (.105, .42), (.09, .45), (0, .45)], 'graphite', IRON, n=28)
    for i in range(7):
        k.cyl((x, 2.90 + i * .052, -.15), (x, 2.918 + i * .052, -.15), .118, 'graphite', IRON_PALE, n=28)
    k.lathe((x, 2.705, -.04), (0, 0, 1), [(.075, 0), (.075, .016), (.064, .022), (.060, .012), (0, .012)], 'alloy', ALLOY, n=28)
    k.sheet(circle(x, 2.705, .058, 24), -.026, 'gloss', INK)
    k.sheet(rect(x - .004, 2.70, x + .004, 2.752), -.0255, 'print', WHITE)
    for dx, col in ((-.055, ALLOY), (.055, DARK_ALLOY)):
        k.cyl((x + dx, 3.30, -.16), (x + dx, 3.74, -.16), .018, 'alloy', col, n=10)
    k.sheet(rect(x - .09, 2.575, x - .03, 2.595), -.0395, 'signal', GREEN)
    with k.overhead(y1 - .002):
        k.sheet(rect(x0 + .16, -.10, x1 - .16, -.07), 0, 'lamp', tuple(c * .6 for c in DAY))
        k.light('area', ((x0 + x1) / 2, -.085, .01), (0, 0, 1), DAY, 14, size=x1 - x0 - .34, size_y=.03, spread=math.radians(170))


def latch(k, x, y, r=.017):
    """Quarter turn fastener of a cover."""
    k.lathe((x, y, 0), (0, 0, 1), [(r * 1.24, 0), (r * 1.20, .0016), (r * 1.06, .0016), (r, .0006)], 'alloy', DARK_ALLOY, n=28)
    k.sheet(circle(x, y, r, 28), .0006, 'steel', ALLOY)
    k.sheet(rect(x - r * .62, y - .0022, x + r * .62, y + .0022), .0011, 'void', INK)


def hood(k):
    """Housing of the drive electronics. Its face leans out towards the lower
    edge, where a lamp washes the cover."""
    a = math.atan2(LEAN, TOP - HOOD)
    length = math.hypot(LEAN, TOP - HOOD)
    y1 = length - .010
    x1 = RING_U
    with k.pitched(0, HOOD, LEAN, math.degrees(a)):
        # a heavy lower plate with the inlet, a lid over it
        split = 1.06
        vent = cut(U0 + .22, .30, x1 - .26, .80, .10)
        k.plate(cut(U0, 0, x1, split - GAP, .12, '1100'), .035, .075, 'shell', PANEL, .022, [vent], edge=('graphite', GRAPHITE))
        k.louvre(U0 + .20, .28, x1 - .24, .82, .020, pitch=.090, depth=.05, col=IRON_PALE, blade=.022)
        k.sheet(rect(U0 + .004, 0, x1 - .002, y1), -.041, 'graphite', INK, [offset(vent, -.04)])
        lid = [(U0, split + GAP), (x1, split + GAP), (x1, y1 - GAP), (U0, y1 - GAP)]
        inner = cut(U0 + .16, split + .16, x1 - .20, y1 - .16, .09)
        k.plate(lid, 0, .040, 'shell', PALE, .018, [inner], edge=('graphite', GRAPHITE))
        k.plate(offset(inner, .014), -.012, .026, 'shell', SLATE, .010)
        for x, y in ((U0 + .08, split + .10), (x1 - .10, split + .10), (U0 + .08, y1 - .09), (x1 - .10, y1 - .09)):
            k.screw(x, y, 0, .018)
        for x in (U0 + .11, x1 - .13):
            for y in (.18, split - .16):
                k.screw(x, y, .035, .020)
    # cheeks and underside
    for x, d in ((U0 + .004, (-1, 0, 0)), (x1 - .002, (1, 0, 0))):
        k.face([(x, HOOD + .004, -.06), (x, HOOD + .004, LEAN - .012), (x, TOP - .02, -.010), (x, TOP - .02, -.06)], d, 'graphite', GRAPHITE)
    with k.overhead(HOOD + .004):
        k.sheet(rect(U0 + .004, -.06, x1 - .002, LEAN - .012), 0, 'graphite', GRAPHITE)
        k.channel_light(U0 + .10, LEAN - .065, x1 - .14, LEAN - .040, .001, DAY, 60, depth=.002)


def console(k):
    """Control bay: display with three keys on the left, crew reader and the
    manual release on the right. The console leans back inside the bay."""
    x0, y0, x1, y1 = BAY
    k.tray(cut(x0, y0, x1, y1, .040), 0, .175, 'graphite', GRAPHITE, lip=.012, lipcol=DARK_ALLOY)
    # lamp under the upper lip
    k.box((x0 + .06, y1 - .008, -.052), (x1 - .06, y1, -.026), 'graphite', GRAPHITE)
    with k.overhead(y1 - .008):
        k.sheet(rect(x0 + .066, -.047, x1 - .066, -.031), .0004, 'lamp', tuple(c * .5 for c in DAY))
        k.light('area', ((x0 + x1) / 2, -.039, .004), (0, 0, 1), DAY, 5, size=x1 - x0 - .13, size_y=.016, spread=math.radians(170))
    with k.pitched((x0 + x1) / 2, y0 + .024, -.040, TILT):
        recess = cut(-.035, .040, .345, .362, .020)
        k.plate(cut(-.370, 0, -.0535, .600, .022, '1001'), 0, .030, 'graphite', SLATE, .003)
        k.plate(cut(-.0500, 0, .370, .600, .022, '0110'), 0, .030, 'graphite', SLATE, .003, [offset(recess, -.002)])
        for x, y in ((-.360, .119), (-.0615, .119), (.357, .384), (.352, .018), (-.0425, .018)):
            k.screw(x, y, 0, .005)
        # display
        k.plate(rect(-.350, .134, -.068, .584), .003, .003, 'gloss', INK, .002)
        u, v, w, h = ATLAS['slots']['lock']
        W, H = ATLAS['size']
        k.screen(-.344, .1405, -.074, .5725, .0034, (u / W, v / H, (u + w) / W, (v + h) / H))
        for i, (name, lit) in enumerate((('OPEN', GREEN), ('HOLD', None), ('CLOSE', None))):
            key(k, -.350 + i * .0965, .042, .089, .064, name, lit)
        reader(k, -.035, .408, .345, .584)
        k.text('MANUAL RELEASE', .021, 'print', WHITE, x=-.033, y=.375, z=0, spacing=1.05)
        k.text('PULL', .021, 'print', GREY, x=.337, y=.375, z=0, align='r', spacing=1.05)
        release(k, recess)


def key(k, x, y, w, h, name, lit):
    """Push key with an engraved legend and its own state bar."""
    k.sheet(rect(x, y, x + w, y + h), .0004, 'void', INK)
    k.plate(rounded(x + .002, y + .002, x + w - .002, y + h - .002, .004, 3), .007, .007, 'soft', GRAPHITE, .002)
    k.sheet(rect(x + .012, y + h - .017, x + w - .012, y + h - .0135), .0074, 'signal' if lit else 'print', lit or SLATE)
    k.text(name, .0165, 'print', WHITE, align='c', x=x + w / 2, y=y + .017, z=.007, lift=.0005, spacing=1.05)


def reader(k, x0, y0, x1, y1):
    """Crew tag reader behind black glass."""
    k.plate(rect(x0, y0, x1, y1), .003, .003, 'gloss', INK, .002)
    cx, cy = x0 + .090, (y0 + y1) / 2
    w, h, t, e = .050, .034, .0022, .016
    for s in (-1, 1):
        for r in (-1, 1):
            ax, ay = cx + s * w, cy + r * h
            for bx, by in ((ax - s * e, ay - r * t), (ax - s * t, ay - r * e)):
                k.sheet(rect(min(ax, bx), min(ay, by), max(ax, bx), max(ay, by)), .0036, 'print', WHITE)
    k.sheet(rect(cx - .026, cy - .002, cx + .026, cy + .002), .0036, 'signal', ICE)
    k.text('CREW TAG', .021, 'print', GREY, x=x0 + .180, y=cy + .012, z=.003, lift=.0006, spacing=1.05)
    k.text('HOLD TO READ', .0135, 'print', GREY, x=x0 + .180, y=cy - .018, z=.003, lift=.0006, spacing=1.05)


def release(k, recess):
    """Manual release: an ochre lever that swings out and up, between two
    guard cheeks."""
    k.pocket(recess, -.003, .042, 'graphite', GRAPHITE, ('graphite', INK))
    px, ox = .155, .100                         # middle and half width of the lever
    py, pz = .300, -.010                        # its shaft
    for s in (-1, 1):
        x = px + s * (ox + .020)
        cheek = [(.066, -.045), (.066, .040), (.076, .050), (.120, .050), (.318, .004), (.330, -.006), (.330, -.045)]
        loft(k, [(x - .005, cheek[::-1]), (x + .005, cheek[::-1])], 'alloy', DARK_ALLOY)
        k.lathe((x + s * .005, py, pz), (s, 0, 0), [(.014, 0), (.014, .003), (.012, .005), (0, .005)], 'steel', STEEL, n=24)
        arm = [(py + .015, pz - .010), (py + .015, pz + .008), (py + .004, pz + .017), (.160, .047), (.118, .047), (.118, .020), (.158, .018), (py - .014, pz - .010)]
        a = px + s * (ox - .010)
        loft(k, [(a - .0065, arm), (a + .0065, arm)], 'alloy', DARK_ALLOY)
    k.cyl((px - ox - .02, py, pz), (px + ox + .02, py, pz), .008, 'steel', STEEL, n=20, caps=(False, False))
    lo, hi = px - ox + .0165, px + ox - .0165
    loft(k, [(lo, chamfered(.117, .151, .015, .049, .009)), (hi, chamfered(.117, .151, .015, .049, .009))], 'shell', OCHRE)
    k.cyl((px - ox - .02, .076, .040), (px + ox + .02, .076, .040), .006, 'steel', DARK_ALLOY, n=16, caps=(False, False))


def flank(k):
    """Outer side of the ring where it stands out from the wall. The lower
    plate wraps the corner, the upper one ends behind the hood."""
    with k.frame((RING_U, 0, 0), (0, 0, -1), (0, 1, 0)):
        k.sheet(rect(-FRONT + .06, 0, -WALL + .06, TOP + .02), -.045, 'graphite', INK)
        k.plate(rect(-FRONT, KICK, -WALL + .05, COVER1), 0, .040, 'shell', SLATE, .008)
        k.plate(rect(-FRONT + .066, COVER1 + .012, -WALL + .05, TOP - .006), 0, .040, 'shell', SLATE, .008, edge=('graphite', INK))
        k.box((-FRONT + .055, 0, -.040), (-WALL + .05, KICK, -.030), 'graphite', GRAPHITE, only=['+z'])
