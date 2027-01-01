"""The corridor of the ring: three stretches with a bend of six degrees between them.

It is meant to be read at one glance: two walls that run from the rail up and over in
single sheets, a line of light along either side of the ceiling, and at the end of both
the pressure door (bulkhead.py). Narrow ribs stand only beside the doors, heavy ones only
where the corridor begins and where it bends. What else there is one finds on the way:
a niche with air and water, one hatch, one grille, and what the neighbours have left.
"""
import bulkhead
import keeps
from fittings import *

H = CORRIDOR_H
JOINT = .006
BEND_RIB = .160                            # half the breadth of the rib that hides a bend
NEAR, FAR = BEND_RIB, .034                 # how much of a stretch it covers, on the inner and on the outer wall
DOOR_BAY = .84                             # from the middle of a door to the ribs beside it
R, END = .017, .100                        # half the breadth of a slim rib; what the frame of the end door covers
LINE = .050                                # breadth of the line of light


def build(k):
    k.group = 'Hall'
    c = CABIN_DOOR[0]
    # (rib, half of it at the inner wall, at the outer wall), then what hangs in the bay after it
    stretch(k, [(RIGHT[0] + .065, .085, .085), (c - DOOR_BAY, R, R), (c + DOOR_BAY, R, R), (RIGHT[1], NEAR, FAR)],
            ['mouth', ('door', c, 'plate.cabin', True, '214'), 'long'])
    with bent(k, 1):
        length = RIGHT[2] - RIGHT[1]
        stretch(k, [(0, NEAR, FAR), (1.95 - DOOR_BAY, R, R), (1.95 + DOOR_BAY, R, R), (length, END, END)], ['plain', ('door', 1.95, 'plate.next', False, '216'), 'plain'])
        bulkhead.build(k, length, 1)
        mat(k, 1.95)
        with k.at(1.56, 0, -(W - .155), ry=math.radians(84)):
            shoes(k)
    with bent(k, -1):
        length = LEFT[0] - LEFT[1]
        stretch(k, [(-length, END, END), (-2.05 - DOOR_BAY, R, R), (-2.05 + DOOR_BAY, R, R), (0, NEAR, FAR)], ['return', ('door', -2.05, 'plate.left', False, '212'), 'plain'])
        bulkhead.build(k, -length, -1)
        parcel(k, -1.36, W - .165)
    for u, a in ((RIGHT[1], BEND / 2), (LEFT[0], -BEND / 2)):
        with k.frame((u, 0, 0), (math.cos(math.radians(a)), 0, math.sin(math.radians(a))), (0, 1, 0)):
            rib(k, 0, BEND_RIB, .070)
            threshold(k, 0, BEND_RIB)


@contextmanager
def bent(k, side):
    a = math.radians(BEND) * side
    with k.frame((RIGHT[1] if side > 0 else LEFT[0], 0, 0), (math.cos(a), 0, math.sin(a)), (0, 1, 0)):
        yield


def cells(a, b, stops, near=1.45):
    """Cut a stretch into panels of about one breadth, always at the stops."""
    out, stops = [], sorted({a, b, *[s for s in stops if a < s < b]})
    for p, q in zip(stops, stops[1:]):
        n = max(1, round((q - p) / near))
        out += [(p + (q - p) * i / n, p + (q - p) * (i + 1) / n) for i in range(n)]
    return out


def stretch(k, ribs, kinds):
    for x, near, far in ribs:
        if near == R:
            slim(k, x, R)
        elif near == .085:
            rib(k, x, near, .060)
            threshold(k, x, near)
    for kind, (x0, n0, f0), (x1, n1, f1) in zip(kinds, ribs, ribs[1:]):
        door = kind if isinstance(kind, tuple) else None
        name = door[0] if door else kind
        a, b = x0 + min(n0, f0), x1 - min(n1, f1)
        floor(k, a, b)
        with k.behind(0):
            inner(k, -x1 + n1 + EDGE, -x0 - n0 - EDGE, name, door)
        with k.ahead(W):
            outer(k, x0 + f0 + EDGE, x1 - f1 - EDGE, name, door)
        ceiling(k, a, b, name)
    if kinds[0] == 'mouth':                                   # on the way out of one's door: where the lift is
        import lobby
        lobby.flag(k, ribs[1][0], W / 2 - .25, W / 2 + .25, 2.190, 2.350, 'sign.ahead', 'sign.back', TOP - .020)


def backing(k, a, b, holes=()):
    k.sheet(rect(a - .03, -.01, b + .03, HY + .03), -.056, 'dark', COAL, holes)
    with slope(k):
        k.sheet(rect(a - .03, -.06, b + .03, .44), -.085, 'dark', COAL)


# ---------------------------------------------------------------- floor

def floor(k, a, b):
    """Plates of dark composite with a worn middle, set in metal; a gutter along either wall."""
    g0, g1 = .262, W - .262
    with k.level(0):
        for p, q in cells(a, b, [], 1.65):
            k.new()
            k.plate(offset(rect(p, g0 + .010, q, g1 - .010), .0020), 0, .004, 'floor', FLOOR, .0014, steps=1)
        for w0, w1 in ((.012, g0), (g1, W - .012)):
            gutter(k, a, w0, b, w1, -.0012, tuple(v * .8 for v in SLATE))
        k.sheet(rect(a, 0, b, W), -.005, 'dark', INK)
        for w in (g0, g1 - .010):
            k.plate(rect(a, w, b, w + .010), .0008, .003, 'dark', GUN, .0005, steps=1)
        # one painted line: it goes to the lift
        k.sheet(rect(a, g0 + .036, b, g0 + .050), ON, 'print', tuple(v * .55 for v in RUST))


# ---------------------------------------------------------------- walls

def inner(k, a, b, name, door):
    """The closed wall, across from the doors."""
    m = (a + b) / 2
    if name != 'long':
        backing(k, a, b)
        shell(k, a, b)
        if name == 'return':                                  # where the air goes back: the one grille of the corridor
            toe(k, a - .02, b + .02)
            hole = rounded(a + .075, .520, b - .075, .800, .010, 4)
            smooth(k, a, TOE, b, LOW, FACE, STONE, holes=[hole])
            k.band(hole, hole, FACE - .004, -.050, 'dark', COAL); k.sheet(hole, -.050, 'void', INK)
            for y in np.linspace(.520, .800, 9)[:-1]:
                k.section([(y + .002, -.001), (y + .0045, .001), (y + .0335, -.027), (y + .031, -.029)], a + .070, b - .070, 'dark', SLATE, caps=False)
            rail(k, a, b)
        else:
            lower(k, a, b, 0 if door else 1.0)
        if door and door[3]:                                  # opposite one's own door: which way
            sign(k, m - .190, 1.500, m + .190, 1.652, FACE + .006, 'sign.way', .80, .010)
        return
    # the long wall: two sheets; a hatch in the one, the niche in the other
    x0, h0, x1, h1 = niche(a, m - EDGE)
    backing(k, a, b, [rect(x0 - .02, h0 - .02, x1 + .02, h1 + .02)])
    lower(k, a, b, 1.0, [m])
    rescue(k, a, m - EDGE)
    shell(k, m + EDGE, b)
    c = (m + b) / 2
    hatch(k, c - .30, 1.16, c + .30, 1.86, FACE, 'H3-07')


def niche(a, b):
    m = (a + b) / 2
    return m - .235, 1.215, m + .235, 1.955


def rescue(k, a, b):
    """Air and water for the first minutes of a bad day: open, lit, and strapped down."""
    x0, n0, x1, n1 = niche(a, b)
    hole = rounded(x0, n0, x1, n1, .022, 6)
    shell(k, a, b, hole=(x0 - .006, n0 - .006, x1 + .006, n1 + .006))
    k.plate(offset(hole, -.016), FACE + .0045, .0050, 'dark', IRON_, .0030, [hole])
    k.band(hole, hole, FACE, -.150, 'panel', SLATE); k.sheet(hole, -.150, 'panel', SLATE)
    # a bottle of water mist, its valve, its hose
    c = x0 + .145
    k.turned((c, n0 + .004, -.072), [(0, 0), (.046, 0), (.052, .006), (.0525, .012), (.0525, .355), (.049, .380), (.036, .402), (.018, .413), (.016, .430), (0, .430)], 'panel', (.300, .030, .018), 48)
    k.turned((c, n0 + .150, -.072), [(.0530, 0), (.0530, .085)], 'print', (.56, .54, .50), 48)
    k.turned((c, n0 + .432, -.072), [(.021, 0), (.021, .026), (.014, .030), (.014, .044), (0, .044)], 'brass', BRASS, 24)
    k.slab((c - .010, n0 + .470, -.110), (c + .010, n0 + .482, -.018), 'dark', GRAPHITE, .004)
    k.slab((c - .008, n0 + .492, -.116), (c + .008, n0 + .503, -.010), 'dark', GRAPHITE, .004)
    k.rope([(c + .016, n0 + .446, -.072), (c + .072, n0 + .440, -.064), (c + .082, n0 + .330, -.058), (c + .070, n0 + .140, -.060), (c + .050, n0 + .098, -.052)], .0078, 'seal', RUBBER, 12, .035)
    # two hoods of clear air, folded, one over the other
    for i, y in enumerate((n0 + .022, n0 + .265)):
        d = x1 - .105
        k.slab((d - .078, y, -.140), (d + .078, y + .205, -.036), 'canvas', (.46, .16, .025), .020, 5)
        k.slab((d - .050, y + .120, -.040), (d + .050, y + .164, -.0345), 'print', (.55, .53, .48), .002)
        k.slab((d - .012, y + .200, -.100), (d + .012, y + .222, -.076), 'canvas', (.05, .05, .05), .004)
    for y in (n0 + .250, n0 + .330):                         # straps
        k.slab((c - .060, y, -.020), (c + .060, y + .022, -.0165), 'canvas', (.045, .046, .048), .0015, 1)
        for s in (-1, 1):
            k.slab((c + s * .056 - .003, y, -.149), (c + s * .056 + .003, y + .022, -.017), 'canvas', (.045, .046, .048), .0015, 1)
        k.slab((c - .018, y - .003, -.0185), (c + .018, y + .025, -.0105), 'steel', GUN, .003)
    with k.lit('Hall.lamps'), facing_down(k, n1 - .002):
        k.sheet(rounded(x0 + .05, -.050, x1 - .05, -.034, .006, 4), .0006, 'lamp', tuple(v * .55 for v in COOL_WHITE))
        k.lamp(((x0 + x1) / 2, -.042, .004), (0, -.25, 1), COOL_WHITE, 1.5, x1 - x0 - .12, .014, 160)
    k.picture(x0 + .02, n1 + .040, x0 + .30, n1 + .124, .0100 + ON, page('label.air'), fin='photo')


def outer(k, a, b, name, door):
    """The wall the cabins lie behind."""
    if door:
        _, c, plate_, own, number = door
        half, head = CABIN_DOOR[1], CABIN_DOOR[2]
        backing(k, a, b, [rect(c - half - .03, -.02, c + half + .03, head + .03)])
        doorset(k, c, a, b, plate_, own, number)
        with slope(k):                                        # a number one can read from afar
            k.text(number, .120, 'print', (.085, .088, .090), font='light', x=c, y=.150, z=FACE + ON)
        return
    backing(k, a, b)
    runs = cells(a, b, [], 1.9)
    lower(k, a, b, 0, [q for _, q in runs[:-1]])
    for i, (p, q) in enumerate(runs):
        shell(k, p + EDGE * (i > 0), q - EDGE * (i < len(runs) - 1))
    if name == 'long':
        p, q = runs[-1]
        sheet_on(k, p + .46, 1.56, FACE + .0012, .19, .202, 'notice', turn=-.020)


# ---------------------------------------------------------------- ceiling

def ceiling(k, a, b, name):
    """One board from wall to wall, hung a little lower than the walls end: along both its sides light comes out of the gap."""
    y0, y1 = -(W - HR - .035), -(HR + .035)
    with k.under(TOP):
        k.sheet(rect(a - .03, -W + HR - .08, b + .03, -HR + .08), -.100, 'dark', COAL)
        runs = cells(a, b, [], 1.9)
        for i, (p, q) in enumerate(runs):
            smooth(k, p + EDGE * (i > 0), y0, q - EDGE * (i < len(runs) - 1), y1, .006, BONE, .040, bevel=.010, r=.012)
        m, power = (a + b) / 2, {'door': 3.6, 'mouth': 6.0}.get(name, 7.0)
        for s, y in ((1, y1 + .026), (-1, y0 - .026)):
            # the trough, and the lamp at its bottom
            lo, hi = sorted((y - s * .0262, y + s * .0300))
            k.section([(lo, -.010), (lo, -.036), (hi, -.036), (hi, -.010), (hi + .002, -.010), (hi + .002, -.040), (lo - .002, -.040), (lo - .002, -.010)], a, b, 'panel', FROST, caps=False)
            with k.lit('Hall.lamps'):
                k.sheet(rect(a, y - LINE / 2, b, y + LINE / 2), -.036 + ON, 'lamp', tuple(v * .80 for v in NEUTRAL))
                k.lamp((m, y, -.031), (0, s * .35, 1), NEUTRAL, power * (b - a), b - a - .01, LINE, 170)


# ---------------------------------------------------------------- doors

def doorset(k, c, a, b, plate_, own, number):
    """Portal of a cabin: a cast frame with a splay, its seal, the sill; the post with plate and pad.
    A neighbour's door is shut for good."""
    half, head = CABIN_DOOR[1], CABIN_DOOR[2]
    l, r, t, z = c - half, c + half, .072, .034
    path = lambda d: [(r + d, 0), (r + d, head + d), (l - d, head + d), (l - d, 0)]
    rows = [(t, -.05), (t, z - .006), (t - .006, z), (.030, z), (.022, z - .006), (.004, -.040), (.001, -.046), (.001, -.060)]
    with k.whole():
        for (d0, z0), (d1, z1), col in zip(rows, rows[1:], (GRAPHITE, IRON_, IRON_, GRAPHITE, GRAPHITE, GRAPHITE, GRAPHITE)):
            p, q = path(d0), path(d1)
            k.mesh([(x, y, z0) for x, y in p] + [(x, y, z1) for x, y in q], [(j, 1 + j, 5 + j, 4 + j) for j in range(3)], 'dark', col)
    for s, x in ((1, r), (-1, l)):                            # the frame's shoe
        k.slab((min(x + s * .001, x + s * (t + .004)), 0, -.05), (max(x + s * .001, x + s * (t + .004)), .070, z + .004), 'alloy', GUN, .004)
    k.box((l, 0, -.105 if own else -.16), (r, .0045, .030), 'alloy', GUN, only=['+y', '+z', '-z'])
    for zz in np.linspace(-.110, .018, 7):
        k.box((l, .0045, zz - .0018), (r, .0058, zz + .0018), 'alloy', ALLOY, only=['+y', '+z', '-z'])
    # the wall beside and over it: the same shells, here down to the foot
    for p, q, s in ((a, l - t - EDGE, -1), (r + t + EDGE, b, 1)):
        toe(k, p - .02 * (s < 0), q + .02 * (s > 0))
        shell(k, p, q, TOE)
    shell(k, l - t + EDGE, r + t - EDGE, head + t + 2 * EDGE)
    k.sheet(rect(l - t - .01, head + t - .001, r + t + .01, HY + .02), -.050, 'dark', COAL)
    if not own:
        zz = -.085
        for x0, x1, key in ((l - .001, l, '+x'), (r, r + .001, '-x')):
            k.box((x0, 0, zz - .03), (x1, head, -.045), 'dark', SLATE, only=[key])
        k.box((l, head, zz - .03), (r, head + .001, -.045), 'dark', SLATE, only=['-y'])
        k.slab((l - .002, .006, zz - .012), (l + .010, head, zz + .006), 'seal', RUBBER, .003)
        k.slab((r - .006, .006, zz - .012), (r + .002, head, zz + .006), 'seal', RUBBER, .003)
        k.slab((l, head - .006, zz - .012), (r, head + .002, zz + .006), 'seal', RUBBER, .003)
        leaf(k, l + .011, r - .004, .010, head - .006, zz, l + .011, BONE, number)
        k.sheet(rect(l - .02, -.01, r + .02, head + .02), zz - .032, 'void', INK)
    # a warm lamp in the head of the frame: somebody lives here
    with k.lit('Hall.lamps'), facing_down(k, head - .0005):
        k.sheet(rounded(c - .30, -.034, c + .30, -.018, .0079, 6), ON, 'lamp', tuple(v * .85 for v in WARM))
        k.lamp((c, -.026, .004), (0, .22, 1), WARM, 6.5 if own else 4.2, .58, .014, 160)
    # the post: name plate, and under it a pad with a ring that glows
    x, y = (r + t + b) / 2, 1.53
    k.plate(rounded(x - .083, y - .043, x + .083, y + .043, .008, 5), .0190, .010, 'dark', IRON_, .003)
    k.plate(rounded(x - .080, y - .040, x + .080, y + .040, .005, 4), .0196, .001, 'gloss', INK, .0005)
    k.picture(x - .079, y - .0395, x + .079, y + .0395, .0196 + ON, page(plate_), gain=.5)
    k.anchor(plate_, at=(x, y, .020), size=[.158, .079])
    y = 1.27
    k.plate(rounded(x - .040, y - .066, x + .040, y + .066, .010, 6), .0200, .011, 'dark', GRAPHITE, .0035)
    k.turned((x, y + .020, .0200), [(.0270, 0), (.0270, .0016), (.0240, .0026), (.0228, .0016), (.0228, .0002)], 'steel', GUN, 40, (0, 0, 1))
    k.sheet(circle(x, y + .020, .0228, 40), .0200 + ON, 'signal', tuple(v * (.60 if own else .18) for v in ICE), [circle(x, y + .020, .0208, 40)])
    k.turned((x, y + .020, .0200), [(.0206, 0), (.0206, .0018), (.0190, .0026), (.0080, .0016), (0, .0013)], 'gloss', INK, 40, (0, 0, 1))
    for i in range(4):
        k.sheet(slot(x - .016, x + .016, y - .022 - i * .0070, .0013, 5), .0200 + ON, 'void', INK)
    for dx in (-.032, .032):
        for dy in (-.058, .058):
            k.screw(x + dx, y + dy, .0200, .0026)


def mat(k, x):
    """Somebody has laid a mat before the door: bristle in a rubber edge."""
    with k.level(0, x - .06, W - .315):
        o = rounded(-.33, -.20, .33, .20, .018, 5)
        k.plate(o, .0065, .0065, 'seal', RUBBER, .003, [offset(o, .022)])
        k.sheet(offset(o, .021), .0052, 'carpet', (.105, .078, .050))


# ---------------------------------------------------------------- what people leave

def shoes(k):
    """The neighbour takes them off before he goes in."""
    for i, (x, z, turn) in enumerate(((0, .0, 3), (.035, .118, -12))):
        with k.at(x, .0, z, ry=math.radians(turn)):
            keeps.boot(k, 1 if i else -1, high=.066, col=(.20, .205, .20), sole=(.42, .40, .36), fin='canvas', lace=(.5, .49, .46))


def parcel(k, u, w):
    """Left leaning on the wall by whoever brought it."""
    with k.at(u, 0, -w, ry=math.radians(4)):
        with k.at(0, .0157, .0, rx=math.radians(-9)):           # (it leans back: it stands on its rear edge)
            a, h, d, card = .19, .27, .10, (.30, .205, .115)
            k.slab((-a, 0, -d), (a, h, d), 'paper', card, .0035, 2)
            with k.lying(0, h, 0):
                k.sheet(rect(-a + .002, -.0012, a - .002, .0012), .0010, 'dark', (.09, .06, .035))
                k.sheet(rect(-a - .0012, -.024, a + .0012, .024), .0016, 'plastic', (.36, .28, .17))
            for s in (-1, 1):
                with k.frame((s * (a + .0004), 0, 0), (0, 0, -s), (0, 1, 0)):
                    k.sheet(rect(-.024, h - .062, .024, h + .0016), .0010, 'plastic', (.36, .28, .17))
            k.picture(-.135, .085, .035, .198, d + ON, page('parcel'), fin='photo')
            k.anchor('parcel', at=(0, h / 2, d), look=(0, 0, 1))
