"""The trunk the car goes down in: eight metres by nine, with the lift on one side of it
and everything else the ring lives on at the other. In lengths of six metres that follow
on from each other, of three kinds: shut in, shut in with a landing and its door, and one
that is nothing but frames, with the sky between them.

Seven metres go by in a second. Whatever repeats upwards more often than every metre and a
half only flickers; what runs upwards can be as fine as it likes. So what there is to see
runs from frame to frame, and what lies across is few and heavy. It is a young station:
walls are cast in large folded sheets with narrow seams, blades of steel stand between
them, and light comes out of slots behind the blades and grazes the folds. (Pressed
panels, rows of bolts and quilts round the pipes made an old submarine of it.) Every face
is drawn towards the car.

Foot of a length at y = 0. X to the right of who looks out of the car, Z towards the car,
nought at the near side of the trunk (k.behind).
"""
import landing
from hall import IRON_
from joinery import *

NEAR, FAR, HALF = SHAFT
DEEP = NEAR - FAR                          # how far the far wall is
L, RING = MODULE, 5.2                      # a length, and the height of the frame in it that carries the light
CUT = 1.15                                 # the far corners are cut off
FRAME, TALL = .46, .44                     # how far a frame stands in, how tall it is
SLOT = (.235, .060)                        # where the lamps of the corners stand: from the end of the wall, out from it
RAIL = 1.235                               # the car's rails, either side of the glass
LOW_, HIGH = RING + TALL / 2 + .10 - L, RING - TALL / 2 - .10       # between the flanges of two frames
RIB = .30                                  # how far the ribs of the walls stand in
AXIS = -DEEP + .86                         # the mains hang this far out: clear of the frames
IRON, PALE = (.060, .063, .066), (.150, .152, .150)                 # paint of what carries, and its worn edges
ARMOUR = ((.150, .154, .157), (.118, .122, .126), (.176, .179, .178))
WRAP, TAPE = (.255, .248, .228), (.070, .073, .076)
BARE = (.165, .170, .170)                  # the pipes' own paint, where their wrapping ends
CAST = (.096, .099, .102)
SOOT = (.022, .023, .025)
LIGHT = (.90, .95, 1)
LATE = (1, .84, .64)                       # the light of a landing
NEAR_FIN = 'iron'


def build(k):
    for name, part in (('ShaftShut', shut), ('ShaftDoor', door), ('ShaftOpen', open_)):
        k.group = name
        with k.behind(NEAR):
            part(k)
    k.group = 'ShaftShut'
    with k.behind(NEAR), k.lit('Shaft.ring'):
        # the lengths above and below are lit as well
        for d in (-2 * L, -L, 0, L):
            light(k, RING + d)


# ---------------------------------------------------------------- the line of the walls

def line(d=0.0):
    """Inner line of the trunk, from the near end of its left side round to that of the right, `d` in from the walls. (x, z)"""
    h, b, c = HALF - d, -DEEP + d, CUT - .414 * d
    return [(-h, .25), (-h, b + c), (-h + c, b), (h - c, b), (h, b + c), (h, .25)]


def sides(d=0.0):
    """Each wall as (foot of its frame, direction, length). In that frame X runs along the wall and Z into the trunk."""
    p = line(d)
    for (x0, z0), (x1, z1) in zip(p, p[1:]):
        n = np.array([x1 - x0, 0, z1 - z0])
        long = float(np.linalg.norm(n))
        yield (x0, 0, z0), n / long, long


def hoop(k, rows, fin, cols):
    """Carry a section (d, y) round the walls; None leaves a strip out."""
    for (d0, y0), (d1, y1), col in zip(rows, rows[1:], cols):
        if col:
            p, q = line(d0), line(d1)
            k.mesh([(x, y0, z) for x, z in p] + [(x, y1, z) for x, z in q], [(6 + j, 7 + j, 1 + j, j) for j in range(5)], fin, col)


def upright(k, outline, y0, y1, fin, col, edge=None, r=0.0, steps=2, ends='both'):
    """A bar of any section (x, z), from y0 to y1. Rounded corners take `edge`, as paint does that is worn there."""
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(outline, outline[1:] + outline[:1]))
    p = list(outline) if area > 0 else list(outline)[::-1]
    sharp = len(p)
    if r:
        p = fillet(p, r, steps)
    n, worn = len(p), (steps + 1) if r else 0
    cols = [edge if edge and worn and len(p) == sharp * worn and i % worn < worn - 1 else col for i in range(n)]
    k.new()
    with k.whole(), k.along('y'):
        k.mesh([(x, y0, z) for x, z in p] + [(x, y1, z) for x, z in p], [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)], fin, cols)
        if ends in ('both', 'top'):
            k.mesh([(x, y1, z) for x, z in p], [tuple(reversed(range(n)))], fin, col)
        if ends in ('both', 'foot'):
            k.mesh([(x, y0, z) for x, z in p], [tuple(range(n))], fin, col)


def bolt(k, x, y, z, r=.024, axis=(0, 0, 1), fin='zinc', col=GUN):
    """A washer, a nut with its corners taken off, the end of the stud."""
    k.turned((x, y, z), [(r * 1.55, 0), (r * 1.55, r * .22), (r * 1.48, r * .28), (0, r * .28)], fin, col, 14, axis)
    at = np.array((x, y, z)) + np.array(axis, float) * r * .28
    k.turned(tuple(at), [(r, 0), (r, r * .72), (r * .86, r * .90), (r * .46, r * .90), (r * .46, r * 1.25), (r * .38, r * 1.32), (0, r * 1.32)], fin, col, 6, axis)


def collar(k, x, y, z, r, tall, thick, fin, col, edge=PALE, n=36):
    """A ring round an upright pipe."""
    b = min(.006, thick * .4)
    k.lathe((x, y, z), (0, 1, 0), [(r, 0), (r + thick - b, 0), (r + thick, b), (r + thick, tall - b), (r + thick - b, tall), (r, tall)], fin, col, n=n, cols=[col, edge, col, edge, col])


# ---------------------------------------------------------------- light

def fixtures(wide):
    """Where the lamps stand along a wall: lengths of a metre and a bit with a cap between them."""
    n = max(1, round(wide / 1.45))
    step = wide / n
    return [(i * step + .09, (i + 1) * step - .09) for i in range(n)]


def light(k, y):
    for (o, n, long), strong in zip(sides(FRAME - .10), (60, 62, 60, 62, 60)):
        inward = np.array([-n[2], 0, n[0]]) * -1
        for a, b in fixtures(long):
            m = np.array(o) + n * (a + b) / 2 + [0, y - TALL / 2 - .020, 0]
            k.light('area', tuple(m), tuple(np.array([0, -1, 0]) - inward * .42), LIGHT, strong * (b - a) / 1.3 * .36, size=b - a - .04, size_y=.06, spread=math.radians(150), group='Shaft.ring')
    # the slots in the cut corners, which go on from length to length
    for i, (o, n, long) in enumerate(sides()):
        if i in (1, 3):
            with k.frame((o[0], y - RING, o[2]), n, (0, 1, 0)):
                for s, x in ((-1, SLOT[0]), (1, long - SLOT[0])):
                    k.light('area', (x, (LOW_ + HIGH) / 2, SLOT[1] + .004), (-s * .9, 0, .5), LIGHT, 20, size=.035, size_y=HIGH - LOW_ - .1, spread=math.radians(160), group='Shaft.ring')


def frame(k, fin=NEAR_FIN):
    """The ring that holds the trunk together: a deep channel between two flanges, webs across it, a plate bolted over
    every corner, and the lamps let into its underside."""
    y0, y1, t = RING - TALL / 2, RING + TALL / 2, FRAME
    with k.whole():
        hoop(k, [(0, y1 + .09), (.07, y1 + .09), (.085, y1 + .075), (.085, y1 + .012), (t - .014, y1 + .012), (t, y1 - .002), (t, y1 - .058), (t - .012, y1 - .068), (t - .17, y1 - .080),
                 (t - .17, y0 + .080), (t - .012, y0 + .068), (t, y0 + .058), (t, y0 + .002), (t - .014, y0 - .012), (t - .045, y0 - .012), (t - .055, y0 + .034), (t - .145, y0 + .034), (t - .155, y0 - .012),
                 (.085, y0 - .012), (.085, y0 - .075), (.07, y0 - .09), (0, y0 - .09)],
             fin, [IRON, PALE, IRON, IRON, PALE, IRON, PALE, IRON, SOOT, IRON, PALE, IRON, PALE, IRON, SOOT, SOOT, SOOT, IRON, IRON, PALE, IRON])
    with k.lit('Shaft.ring'):
        for o, n, long in sides(FRAME - .10):
            with k.frame((o[0], y0 + .004, o[2]), n, (-n[2], 0, n[0])):                  # Y into the trunk, Z down
                for a, b in fixtures(long):
                    k.sheet(rounded(a, -.030, b, .030, .012, 3), 0, 'lamp', tuple(v * .95 for v in LIGHT))
                    for x in (a - .05, b + .0):
                        k.box((x, -.043, -.03), (x + .05, .043, .012), fin, CAST, only=['+x', '-x', '+z'])
    for i, (o, n, long) in enumerate(sides(FRAME)):
        with k.frame(o, n, (0, 1, 0)):
            for s, x in ((1, 0), (-1, long)):             # where its lengths are joined, at the corners
                if (i, s) in ((0, 1), (4, -1)):
                    continue
                a, b = sorted((x + s * .006, x + s * .34))
                k.plate(cut(a, y0 + .070, b, y1 - .070, .05, '0110' if s > 0 else '1001'), -.030, .14, fin, CAST, .008, rim=PALE)
                for v in (-.075, .075):
                    bolt(k, x + s * .17, RING + v, -.030, .019)


# ---------------------------------------------------------------- walls

def rib(k, x, y0=LOW_, y1=HIGH, deep=RIB, col=IRON):
    """A blade from frame to frame, thin at its edge."""
    upright(k, [(x - .070, -.02), (x + .070, -.02), (x + .060, .05), (x + .018, deep), (x - .018, deep), (x - .060, .05)], y0, y1, 'iron', col, PALE, .006, ends='')


def armour(k, x0, x1, y0=LOW_ + .05, y1=HIGH - .05, at=None, tone=0, z=.10, fold=.5, lean=.055):
    """A cast sheet between two blades, folded along its height: it rises to the fold, lies flat beyond it, and is cut
    back at its edges. One narrow seam across."""
    b, wide = .007, x1 - x0
    f = x0 + wide * fold
    sec = [(x0, z - .09), (x0, z - lean - b), (x0 + b * .4, z - lean - b * .3), (x0 + b, z - lean), (f - .010, z - .004), (f + .004, z), (x1 - .060, z), (x1 - .050, z - .002), (x1 - b, z - .026), (x1 - b * .3, z - .026 - b * .5), (x1, z - .026 - b), (x1, z - .09)]
    back = lambda d: [(min(max(x, x0 + d), x1 - d), w - d if w > z - .089 else w) for x, w in sec]
    col = ARMOUR[tone % 3]
    cols = [SOOT, PALE, PALE, col, col, col, col, col, PALE, PALE, SOOT]
    # the light changes across a sheet, by the shadow of its blades: columns for it to change at, or it shows teeth
    fine, tint = [], []
    for (p, q), c in zip(zip(sec, sec[1:]), cols):
        m = max(1, round((q[0] - p[0]) / .11))
        fine += [(p[0] + (q[0] - p[0]) * i / m, p[1] + (q[1] - p[1]) * i / m) for i in range(m)]
        tint += [c] * m
    sec, cols = fine + [sec[-1]], tint
    n = len(sec)
    for a, c in (((y0, at - .009), (at + .009, y1)) if at else ((y0, y1),)):
        rows = [(a, b), (a + b * .4, b * .35), (a + b, 0), (c - b, 0), (c - b * .4, b * .35), (c, b)]
        pts = [(x, y, w) for y, d in rows for x, w in back(d)]
        faces, tones = [], []
        for r in range(len(rows) - 1):
            for i in range(n - 1):
                faces.append((r * n + i, r * n + i + 1, (r + 1) * n + i + 1, (r + 1) * n + i))
                tones.append(cols[i] if r == 2 or cols[i] == SOOT else PALE)
        k.new()
        with k.whole(), k.along('y'):
            k.mesh(pts, faces, 'panel', tones)
            for y, up in ((a, False), (c, True)):
                p = [(x, y, w) for x, w in back(b)]
                k.mesh(p, [tuple(range(n))[::-1] if up else tuple(range(n))], 'iron', SOOT)


def fins(k, x0, x1, y0, y1, pitch=.210, deep=.120, col=(.190, .194, .197)):
    """A radiator: upright fins let into a shallow tray. Thick ones and few: thinner than a pixel they break up into dots."""
    n = max(3, int((x1 - x0 - .06) / pitch))
    step = (x1 - x0 - .06) / n
    k.plate(cut(x0, y0, x1, y1, .05), .030, .03, 'iron', CAST, .006, rim=PALE)
    for i in range(n):
        x = x0 + .03 + (i + .5) * step
        upright(k, [(x - .046, .029), (x + .046, .029), (x + .026, deep), (x - .026, deep)], y0 + .07, y1 - .07, 'panel', col, ends='both')


def bundle(k, x0, x1, z, rng, count, y0=0.0, y1=L, straps=(1.15, 3.35)):
    """Cables that run up a tray. They hang a little, each in its own way, and are caught by straps; the ends meet those of the next length."""
    upright(k, [(x0 - .045, z - .075), (x1 + .045, z - .075), (x1 + .045, z + .035), (x1 + .030, z + .035), (x1 + .030, z - .058), (x0 - .030, z - .058), (x0 - .030, z + .035), (x0 - .045, z + .035)], y0, y1, 'zinc', (.155, .158, .160), ends='')
    tones = [SOOT, SOOT, (.034, .035, .038), (.090, .038, .018), SOOT, (.040, .052, .060), SOOT, (.120, .118, .108)]
    x, i = x0, 0
    while i < count:
        r = float(rng.uniform(.013, .028))
        if x + 2 * r > x1:
            break
        knots = [y0, *[y for y in straps if y0 < y < y1], y1]
        ys, phase = np.linspace(y0, y1, 15), float(rng.uniform(0, 6.28))
        sway = lambda y: float(np.prod([min(1, abs(y - q) / .55) for q in knots]))
        pts = [(x + r + .011 * sway(y) * math.sin(1.7 * y + phase), y, z - .050 + r + .012 * sway(y) * (1 + math.sin(2.3 * y + 2 * phase))) for y in ys]
        k.rope(pts, r, 'plastic', tones[int(rng.integers(len(tones)))], 9)
        x += 2 * r + float(rng.uniform(.001, .008)); i += 1
    for y in straps:
        if y0 < y < y1:
            k.slab((x0 - .060, y - .022, z - .010), (x1 + .060, y + .022, z + .026), 'iron', CAST, .006, 2)
            for x in (x0 - .038, x1 + .038):
                bolt(k, x, y, z + .025, .010)


# ---------------------------------------------------------------- what runs along the far wall

def jacket(k, x, z, r, rng, y0, y1, seams):
    """A main in its jacket: shells of a soft composite that are drawn tight by flat bands. Not one of them is quite round."""
    n, rows, last = 32, [], None
    phase = rng.uniform(0, 6.28, 6)
    cuts = [y0, *seams, y1]
    for a, b in zip(cuts, cuts[1:]):
        a, b, rows = a + .030, b - .030, []
        for y, d in [(a, .016), (a + .006, .006), (a + .020, .0), *[(v, 0) for v in np.linspace(a + .07, b - .07, max(2, int((b - a) / .11)))], (b - .020, .0), (b - .006, .006), (b, .016)]:
            ease = min(1, min(y - a, b - y) / .25)
            row = []
            for i in range(n):
                t = 2 * math.pi * i / n
                dent = .0024 * math.sin(3 * t + phase[0] + 1.3 * y) + .0018 * math.sin(5 * t - 2.1 * y + phase[1]) + .0016 * math.sin(2 * t + 3.3 * y + phase[2])
                row.append((x + (r - d + ease * (.003 + dent)) * math.sin(t), y, z + (r - d + ease * (.003 + dent)) * math.cos(t)))
            rows.append(row)
        k.loft(rows, 'lagging', WRAP, round_=True)
    for v in cuts:
        k.lathe((x, v - .034, z), (0, 1, 0), [(r - .020, 0), (r - .010, .002), (r - .010, .066), (r - .020, .068)], 'iron', TAPE, n=n)
    # the seam down the side one sees, closed by a strip
    a = .55
    with k.frame((x, 0, z), (math.cos(a), 0, -math.sin(a)), (0, 1, 0)):
        for v, w in zip(cuts, cuts[1:]):
            k.slab((-.017, v + .045, r - .010), (.017, w - .045, r + .0095), 'iron', TAPE, .004, 1)


def joint(k, x, y, z, r, count=10, fin='iron'):
    """Two flanges with what seals them between, and the bolts all round."""
    wide = r + .088
    for s in (-1, 1):
        a, b = sorted((y + s * .004, y + s * .046))
        k.lathe((x, a, z), (0, 1, 0), [(r, 0), (wide - .005, 0), (wide, .005), (wide, b - a - .005), (wide - .005, b - a), (r, b - a)], fin, CAST, n=40, cols=[CAST, PALE, CAST, PALE, CAST])
        k.lathe((x, y + s * .046, z), (0, 1, 0), [(r + .030, 0), (r + .002, .060)] if s > 0 else [(r + .002, -.060), (r + .030, 0)], fin, CAST, n=40)           # the weld neck
    k.lathe((x, y - .005, z), (0, 1, 0), [(wide - .020, 0), (wide - .020, .010)], 'seal', RUBBER, n=40)
    for i in range(count):
        t = 2 * math.pi * (i + .5) / count
        if math.cos(t) < -.35:                           # (nobody sees those at the back)
            continue
        bx, bz = x + (r + .054) * math.sin(t), z + (r + .054) * math.cos(t)
        for s in (-1, 1):
            bolt(k, bx, y + s * .046, bz, .0155, (0, s, 0))


def mains(k, seed):
    """Water there and back in its wrapping, air in a bare pipe. A cradle on every frame carries them."""
    rng = np.random.default_rng(seed)
    y0, y1 = .02, 4.30
    run = [(-2.36, .245), (-1.68, .245)]
    for i, (x, r) in enumerate(run):
        k.rope([(x, y1 - .1, AXIS), (x, L + y0 + .1, AXIS)], r - .050, 'iron', BARE, 36)
        jacket(k, x, AXIS, r, rng, y0, y1, [(1.52,), (2.86,)][i])
        joint(k, x, 4.62, AXIS, r - .050)
    # the air: a welded pipe of bare metal, with a seam where its lengths meet and a band that says what is in it
    x, r = -1.13, .125
    k.rope([(x, 0, AXIS), (x, L, AXIS)], r, 'zinc', (.300, .302, .300), 28)
    for y in (1.62, 4.10):
        k.lathe((x, y, AXIS), (0, 1, 0), [(r - .001, -.010), (r + .0045, -.004), (r + .0045, .004), (r - .001, .010)], 'zinc', (.190, .186, .180), n=28)
    k.lathe((x, 2.62, AXIS), (0, 1, 0), [(r + .0016, 0), (r + .0016, .16)], 'coat', (.190, .100, .040), n=28)
    # the cradle
    y = RING + TALL / 2 + .32
    lo, hi = -2.80, -.86
    k.slab((lo, y - .085, AXIS - .36), (hi, y + .085, AXIS - .24), 'iron', IRON, .014)
    for x in (lo + .10, -2.02, hi - .10):                # the brackets it stands on the frame with
        upright(k, [(x - .045, -DEEP + .02), (x + .045, -DEEP + .02), (x + .045, AXIS - .30), (x - .045, AXIS - .30)], y - .075, y + .075, 'iron', CAST, PALE, .010)
        k.slab((x - .11, RING + TALL / 2 + .004, AXIS - .46), (x + .11, RING + TALL / 2 + .034, AXIS - .22), 'iron', CAST, .005)
        k.slab((x - .030, RING + TALL / 2 + .03, AXIS - .44), (x + .030, y - .07, AXIS - .26), 'iron', IRON, .006)
    for x, r in ((run[0][0], .195), (run[1][0], .195), (-1.13, .125)):
        k.slab((x - r - .085, y - .060, AXIS - .26), (x + r + .085, y + .060, AXIS - .012), 'iron', CAST, .010)
        half = [(x + (r + .002) * math.sin(t), (r + .002) * math.cos(t)) for t in np.linspace(-math.pi / 2, math.pi / 2, 15)]
        out = [(x + (r + .034) * math.sin(t), (r + .034) * math.cos(t)) for t in np.linspace(math.pi / 2, -math.pi / 2, 15)]
        upright(k, [(u, AXIS + w) for u, w in half + out], y - .045, y + .045, 'zinc', (.24, .242, .244))
        for s in (-1, 1):
            a, b = sorted((x + s * (r + .030), x + s * (r + .090)))
            k.slab((a, y - .045, AXIS + .002), (b, y + .045, AXIS + .030), 'zinc', (.24, .242, .244), .005, 1)
            bolt(k, x + s * (r + .060), y, AXIS + .029, .015)


def power(k, x=-.50):
    """The ring's power comes up in a cast housing with fins on its face; the lengths are bolted end to end."""
    z = -DEEP + .30
    upright(k, [(x - .17, z), (x + .17, z), (x + .17, z + .25), (x - .17, z + .25)], 0, L, 'iron', CAST, PALE, .020, 3, ends='')
    for i in range(6):
        u = x - .120 + i * .048
        upright(k, [(u - .006, z + .248), (u + .006, z + .248), (u + .004, z + .305), (u - .004, z + .305)], .0, L, 'iron', CAST, ends='')
    for y in (.56, 3.74):
        k.slab((x - .215, y - .075, z - .02), (x + .215, y + .075, z + .325), 'iron', IRON, .016, 3)
        for s in (-1, 1):
            for v in (-.040, .040):
                bolt(k, x + s * .175, y + v, z + .325, .015)
    for y in (2.10,):                                     # holders to the wall
        k.slab((x - .26, y - .05, -DEEP + .05), (x + .26, y + .05, z + .02), 'iron', IRON, .008)


# ---------------------------------------------------------------- the car's rails

def rails(k):
    """What the car runs on: a milled post with a ground edge, in lengths that are bolted end to end behind a plate; an arm holds it at every frame."""
    for s in (-1, 1):
        x = s * RAIL
        sec = [(-.085, -.33), (.085, -.33), (.085, -.305), (.040, -.290), (.032, -.240), (.032, -.200), (.060, -.185), (.060, -.145), (.024, -.135), (-.024, -.135), (-.060, -.145), (-.060, -.185), (-.032, -.200), (-.032, -.240), (-.040, -.290), (-.085, -.305)]
        upright(k, [(x + a, b) for a, b in sec], 0, L, 'iron', CAST, PALE, .0045, 2, ends='')
        upright(k, [(x - .0105, -.137), (x + .0105, -.137), (x + .0105, -.050), (x - .0105, -.050)], 0, L, 'steel', tuple(v * .62 for v in STEEL), None, .002, 1, ends='')
        for a, b in ((-.060, -.030), (.030, .060)):
            upright(k, [(x + a, -.1445), (x + b, -.1445), (x + b, -.138), (x + a, -.138)], 0, L, 'zinc', (.20, .202, .205), ends='')
        # a clip half way, two claws and their bolts
        y = 2.20
        k.slab((x - .135, y - .060, -.350), (x + .135, y + .060, -.318), 'iron', IRON, .006)
        for d in (-1, 1):
            k.slab((x + d * .052, y - .045, -.322), (x + d * .125, y + .045, -.284), 'iron', CAST, .006)
            bolt(k, x + d * .098, y, -.285, .013)
        y = RING
        k.slab((x - .140, y - .235, -.365), (x + .140, y + .235, -.322), 'iron', CAST, .010)
        for d in (-.175, -.060, .060, .175):
            for e in (-.108, .108):
                bolt(k, x + e, y + d, -.323, .013)
        # the arm: a box that grows towards the wall
        a, b = s * (RAIL + .02), s * (HALF - FRAME + .03)
        mid = -.43
        faces = []
        for t, h, w in ((a, .085, .055), (b, .155, .100)):
            faces += [(t, y - h, mid - w), (t, y - h, mid + w), (t, y + h, mid + w), (t, y + h, mid - w)]
        quads = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        k.new(); k.mesh(faces, [q if s > 0 else q[::-1] for q in quads], 'iron', IRON)
        a, b = sorted((b - s * .046, b + s * .02))           # (proud of the flange behind it)
        k.slab((a, y - .205, mid - .16), (b, y + .205, mid + .16), 'iron', CAST, .008)


# ---------------------------------------------------------------- the three kinds

def backing(k):
    """What is seen down the seams. (From the top down, as every hoop: its face is towards the trunk.)"""
    with k.whole():
        hoop(k, [(-.20, HIGH + .2), (-.20, LOW_ - .2)], 'dark', [SOOT])


def flanks(k, seed):
    """The walls on either hand and the cut corners: blades, and between them folded sheets, fins and cables by turns."""
    rng = np.random.default_rng(seed)
    for i, (o, n, long) in enumerate(sides()):
        if i == 2:
            continue
        with k.frame(o, n, (0, 1, 0)):
            if i in (1, 3):
                # a blade near either end, and behind each the slot the light comes from
                for s, x in ((-1, SLOT[0]), (1, long - SLOT[0])):
                    upright(k, [(x + s * .010, -.02), (x + s * .070, -.02), (x + s * .060, .20), (x - s * .050, .245), (x - s * .056, .235), (x + s * .010, .185)], LOW_, HIGH, 'iron', IRON, PALE, .004, ends='')
                    with k.lit('Shaft.ring'):
                        k.sheet(rect(*sorted((x - s * .018, x + s * .009))[:1], LOW_ + .05, sorted((x - s * .018, x + s * .009))[1], HIGH - .05), SLOT[1], 'lamp', tuple(v * .32 for v in LIGHT))
                armour(k, SLOT[0] + .05, long - SLOT[0] - .05, tone=2, at=3.02 if i == 1 else 1.42, z=.055, fold=.42 if i == 1 else .58, lean=.05)
                continue
            m = 5
            xs = [long * j / m for j in range(m + 1)]
            for x in xs[1:-1]:
                rib(k, x)
            what = 'acafa' if i == 0 else 'afaca'
            for j, (a, b, sort) in enumerate(zip(xs, xs[1:], what)):
                a, b = a + .080, b - .080
                if sort == 'a':
                    armour(k, a, b, tone=j + i, at=(3.42, 1.30, 2.46)[(j + i) % 3], fold=.34 if j % 2 else .62)
                elif sort == 'f':
                    fins(k, a + .02, b - .02, LOW_ + .10, 2.62)
                    armour(k, a, b, 2.72, HIGH - .05, tone=j)
                else:
                    armour(k, a, b, tone=1, z=.045, lean=.02)
                    bundle(k, a + .30, b - .30, .165, rng, 14, LOW_ + .02, HIGH - .02, (.95, 3.15))


def shut(k):
    backing(k); frame(k); rails(k); flanks(k, 11); mains(k, 21); power(k)
    far(k)
    with k.at(0, 0, -DEEP):
        rib(k, 1.42)
        armour(k, .14, 1.34, tone=0, at=3.42, fold=.38)
        armour(k, 1.50, 2.72, 2.72, HIGH - .05, tone=2, fold=.60)
        fins(k, 1.52, 2.70, LOW_ + .10, 2.62)


def far(k):
    """Behind the pipes: blades a good way back and a dark wall, and the cables beside them."""
    rng = np.random.default_rng(5)
    with k.at(0, 0, -DEEP):
        for x in (-2.80, -2.02, -.86, .05, 2.81):
            rib(k, x, deep=RIB if x > 0 else .20)
        for a, b, t in ((-2.72, -2.10, 1), (-1.94, -.94, 1), (-.78, -.03, 1)):
            armour(k, a, b, tone=t, at=2.05, z=.055, lean=.035)
        bundle(k, -.225, -.055, .30, rng, 6, 0, L, (1.28, 3.10))


def door(k):
    """A landing for whoever looks after all this. Its door is the lift's own, and one sees by it how big the trunk is."""
    backing(k); frame(k); rails(k); flanks(k, 12); mains(k, 22); power(k)
    far(k)
    c, y = 1.46, .34
    z = -DEEP
    with k.at(0, 0, z):
        armour(k, .14, .98, 3.10, HIGH - .05, tone=0, z=.14, fold=.66, lean=.10)
        armour(k, 1.00, 2.72, 3.10, HIGH - .05, tone=2, z=.14, fold=.22, lean=.10)
        for a, b, f in ((.14, .50, .7), (2.42, 2.72, .3)):
            armour(k, a, b, LOW_ + .05, 3.08, tone=1, z=.07, fold=f, lean=.02)
        # the wall the casing stands on
        k.sheet(rect(.10, LOW_, 2.78, 3.2), .0, 'iron', SOOT)
        k.plate(cut(.56, LOW_ + .06, 2.36, 3.06, .03), .052, .05, 'panel', ARMOUR[1], .007, rim=PALE)
    # the casing of the door stands out from the wall, and in it the door
    out = .40
    with k.at(c, y, z + out):
        with k.whole():
            landing.sweep(k, (landing.OUT, -out), (landing.OUT, -.05), 'coat', landing.CAST)
        landing.portal(k, 'Shaft.ring@ShaftDoor', LATE)
        landing.leaves(k, None, .160, .100, -1)
    with k.lit('Shaft.ring@ShaftDoor'):                    # what falls on the landing out of the frame of the door
        k.light('area', (c, y + landing.HEAD + .02, z + out - .02), (0, -1, .55), LATE, 9, size=1.1, size_y=.05, spread=math.radians(150), group='Shaft.ring@ShaftDoor')
    platform(k, .30, 2.62, y, z, z + 1.62)
    # a pane beside it with one light that says all is well
    with k.at(.32, y + 1.02, z + .07):
        k.plate(rounded(-.085, 0, .085, .44, .014, 3), .030, .030, 'gloss', INK, .004)
        k.sheet(rounded(-.050, .375, .050, .381, .002, 3), .0312, 'signal', (.10, .62, .30))


def platform(k, x0, x1, y, back, front):
    """A cast tongue that grows thicker towards the wall, a blade up either side of it, and one broad rail from blade to blade."""
    o = [(x0, back), (x1, back), (x1, front - .34), (x1 - .34, front), (x0 + .34, front), (x0, front - .34)]
    top = lambda d: [(x + (d if x < (x0 + x1) / 2 else -d), z - (d if z > back + .1 else 0)) for x, z in o]
    rows = [(top(0), y - .010), (top(0), y - .085), (top(.05), y - .125), ([(x, min(z, back + .50)) for x, z in top(.22)], y - .60), ([(x, min(z, back + .02)) for x, z in top(.25)], y - .68)]
    n = len(o)
    with k.whole():
        k.mesh([(x, y, z) for x, z in top(.010)], [tuple(reversed(range(n)))], 'iron', CAST)
        rows = [(top(.010), y)] + rows
        for (p, ya), (q, yb), col in zip(rows, rows[1:], (PALE, CAST, PALE, IRON, IRON)):
            k.mesh([(x, ya, z) for x, z in p] + [(x, yb, z) for x, z in q], [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(1, n)], 'iron', col)
    deck = [(x, z) for x, z in top(.09)]
    k.mesh([(x, y + .005, max(z, back + .44)) for x, z in deck], [tuple(reversed(range(n)))], 'floor', (.060, .063, .066))
    for x in (x0 + .030, x1 - .030):
        k.slab((x - .016, y - .03, back + .30), (x + .016, y + 1.00, back + .52), 'iron', IRON, .006)
        k.slab((x - .016, y - .03, front - .66), (x + .016, y + 1.00, front - .44), 'iron', IRON, .006)
    path = [(x0 + .03, back + .30), (x0 + .03, front - .40), (x0 + .37, front - .05), (x1 - .37, front - .05), (x1 - .03, front - .40), (x1 - .03, back + .30)]
    for lo, hi, t, col in ((y + 1.00, y + 1.07, .030, ARMOUR[2]), (y + .50, y + .535, .010, TAPE)):
        bar(k, path, lo, hi, t, col)
    for x in (x0 + .62, x1 - .62):
        k.slab((x - .060, y - .04, front - .064), (x + .060, y + 1.005, front - .036), 'iron', IRON, .006)


def bar(k, path, y0, y1, half, col):
    """A flat bar on edge along a line of (x, z), mitred at the bends."""
    p = [np.array(v, float) for v in path]
    out = []
    for i in range(len(p)):
        a = p[i] - p[i - 1] if i else p[1] - p[0]
        b = p[i + 1] - p[i] if i + 1 < len(p) else a
        a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
        m = np.array([-(a + b)[1], (a + b)[0]]); m /= np.linalg.norm(m)
        out.append(m * half / max(.5, float(m @ np.array([-a[1], a[0]]))))
    c = min(.008, half * .5)
    ring = lambda q, o: [(q + o * (1 - c / half), y0), (q + o, y0 + c), (q + o, y1 - c), (q + o * (1 - c / half), y1), (q - o * (1 - c / half), y1), (q - o, y1 - c), (q - o, y0 + c), (q - o * (1 - c / half), y0)]
    pts = [(v[0], y, v[1]) for q, o in zip(p, out) for v, y in ring(q, o)]
    k.new()
    k.mesh(pts, [(i * 8 + j, (i + 1) * 8 + j, (i + 1) * 8 + (j + 1) % 8, i * 8 + (j + 1) % 8) for i in range(len(p) - 1) for j in range(8)], 'iron', col)


def open_(k):
    """Nothing but what carries: four posts, the frames, ties across the corners. The mains go on."""
    frame(k); rails(k); mains(k, 23); power(k)
    h, b = HALF, -DEEP
    for x, z in ((-h + CUT, b), (h - CUT, b), (-h, b + CUT), (h, b + CUT), (-h, -2.6), (h, -2.6)):
        upright(k, [(x - .17, z - .17), (x + .17, z - .17), (x + .17, z + .17), (x - .17, z + .17)], LOW_ - .1, HIGH + .1, 'hull', IRON, PALE, .030, 3, ends='')
        for y in (LOW_ + .02, HIGH - .34):
            k.slab((x - .215, y, z - .215), (x + .215, y + .32, z + .215), 'hull', CAST, .020)
    y0, y1 = LOW_, HIGH
    for s in (-1, 1):
        for p, q in (((s * (h - .1), y0, b + CUT), (s * (h - .1), y1, -2.6)), ((s * (h - .1), y1, b + CUT), (s * (h - .1), y0, -2.6))):
            tie(k, p, q)
    for p, q in (((h - CUT, y0, b + .1), (.15, y1, b + .1)), ((h - CUT, y1, b + .1), (.15, y0, b + .1))):
        tie(k, p, q)


def tie(k, p, q):
    """A rod with a fork at either end and a bottle screw in the middle."""
    p, q = np.array(p, float), np.array(q, float)
    way = (q - p) / np.linalg.norm(q - p)
    k.rope([tuple(p), tuple(q)], .030, 'hull', (.150, .153, .158), 12)
    m = (p + q) / 2
    k.turned(tuple(m - way * .22), [(.030, 0), (.052, .03), (.056, .05), (.056, .39), (.052, .41), (.030, .44)], 'hull', CAST, 18, tuple(way))
