"""The lift's door in the ring: portal, leaves, sill, call post. Everything that shows
when it opens is there: the grooves the leaves run in and the shoes that run in them,
the thickness of the leaves, the gap to the car and what hangs over it."""
from hall import COOL_WHITE, IRON_
from joinery import *

A, HEAD = DOOR_HALF, DOOR_HEAD
BACK, FACE = LANDING                       # back and front of the leaves
RUN = (BACK + FACE) / 2


def build(k):
    k.group = 'Hall'
    portal(k)
    sill(k)
    works(k)
    post(k, .98)
    plate(k)
    leaves(k, 'Landing', FACE, BACK, 1)


def portal(k):
    """A splayed frame; its section is swept up one side, over and down the other."""
    t = .150
    rows = [(t, -.03), (t, .014), (t - .004, .018), (.052, .018), (.046, .015), (.006, -.074), (.004, -.078), (0, -.080), (0, FACE + .004), (.030, FACE + .004)]
    cols = [SLATE, GRAPHITE, IRON_, GRAPHITE, IRON_, INK, GRAPHITE, GRAPHITE, INK]
    path = lambda d: [(A + d, 0), (A + d, HEAD + d), (-A - d, HEAD + d), (-A - d, 0)]
    with k.behind(0):
        with k.whole():
            for (a, za), (b, zb), col in zip(rows, rows[1:], cols):
                p, q = path(a), path(b)
                pts = [(x, y, za) for x, y in p] + [(x, y, zb) for x, y in q]
                k.mesh(pts, [(j, 4 + j, 5 + j, 1 + j) for j in range(3)], 'dark', col)
        # a line of light let into the splay
        with k.lit('Hall.lamps'):
            for s in (-1, 1):
                x = lambda d: s * (A + d)
                pts = [(x(.0275), .03, -.0265), (x(.0235), .03, -.0350), (x(.0235), HEAD + .0235, -.0350), (x(.0275), HEAD + .0275, -.0265)]
                pts = [(a - s * .0008, b, c) for a, b, c in pts]
                k.mesh(pts, [(0, 1, 2, 3) if s < 0 else (3, 2, 1, 0)], 'lamp', tuple(c * .20 for c in COOL_WHITE))
        # the leaves shut behind the frame against a brush
        for s in (-1, 1):
            k.box((s * (A + .0005), 0, FACE + .001), (s * (A + .012), HEAD, FACE + .0045), 'felt', INK)


def grooved(k, w0, w1, groove, reach, col=ALLOY):
    """Extruded sill: ribs along it, one groove for the shoes. Lies in the floor, top at 0."""
    # section in (y, z) with z = -w, from the front lip backwards
    pts, w, ribs = [(-.020, -w1)], w1, []
    pts.append((0, -w1))
    g0, g1 = groove + .0042, groove - .0042
    edge = w1 - .006
    while edge > w0 + .006:
        if edge > g0 + .001 and edge - .0065 < g0 + .001:
            pts += [(0, -(g0)), (-.0105, -(g0)), (-.0105, -(g1)), (0, -(g1))]
            edge = g1 - .0040
            continue
        pts += [(0, -edge), (-.0013, -(edge - .0006)), (-.0013, -(edge - .0026)), (0, -(edge - .0032))]
        edge -= .0065
    pts += [(0, -w0), (-.020, -w0)]
    k.section(pts, -reach, reach, 'alloy', col, caps=False)


def sill(k):
    grooved(k, SILL_GAP[1], -.016, RUN, A + .02)
    k.box((-A - .02, -.02, .016), (A + .02, .0012, .004), 'dark', GRAPHITE, only=['+y', '-z'])
    # where the leaves go the groove goes on, out of sight but not out of reach of the light
    for s in (-1, 1):
        k.box((s * (A + .02), -.012, -FACE + .004), (s * 1.34, -.0105, -BACK - .004), 'alloy', GUN, only=['+y'])


def works(k):
    """What the gap shows: the pit is dark; over the head the track, a hanger roller, the belt."""
    g0, g1 = SILL_GAP
    k.box((-A - .05, -.60, -g1), (A + .05, -.02, -g1 + .001), 'dark', GRAPHITE, only=['+z'])
    k.quad((-1.4, -.60, .16), (1.4, -.60, .16), (1.4, -.60, .24), (-1.4, -.60, .24), 'void', INK)
    y = HEAD + .055
    k.box((-1.4, y + .10, .100), (1.4, y + .102, .30), 'void', INK, only=['-y'])
    k.rope([(-1.38, y + .030, -RUN), (1.38, y + .030, -RUN)], .0070, 'steel', STEEL, 10)
    k.box((-1.38, y + .055, -RUN - .006), (1.38, y + .060, -RUN + .006), 'seal', RUBBER)


def leaves(k, name, face, back, out):
    """Two leaves. `out` is the side people see it from at rest: 1 towards +w, -1 the car's own inside."""
    t = face - back
    mid = (face + back) / 2
    for s, node in ((-1, 'L'), (1, 'R')):
        with k.into(name + node):
            lo, hi = sorted((s * .0022, s * (A + .012)))
            y0, y1 = .0065, HEAD + .018
            for w, frame, sign in ((face, k.behind, -1), (back, k.ahead, 1)):
                shown = (w == face) == (out > 0)
                a, b = sorted((sign * lo, sign * hi))
                lead = a if abs(a) < abs(b) else b            # the edge in the middle of the door
                d = 1 if lead == a else -1
                with frame(w):
                    if shown:
                        # one sheet, folded back at its edges; a long shallow well with a softer sheet in it
                        well = rounded(*sorted_box(lead + d * .118, .34, lead + d * .560, 1.98), .012, 5)
                        with k.along('y'):
                            k.plate(rect(a, y0, b, y1), 0, .004, 'panel', FROST if out > 0 else ASH, .0022, [well], skip=True)
                            k.plate(offset(well, .0028), -.0035, .0015, 'panel', ASH if out > 0 else FROST, .0008)
                        k.band(well, well, -.002, -.0065, 'dark', GRAPHITE); k.sheet(offset(well, -.001), -.0062, 'dark', INK)
                        # wear strip along the foot, a grip on the leading edge
                        k.plate(rect(*sorted_box(lead + d * .004, y0 + .008, lead + d * (abs(b - a) - .004), .165)), .0012, .0012, 'alloy', GUN, .0006, steps=1)
                        k.plate(rect(*sorted_box(lead + d * .012, .34, lead + d * .062, 1.98)), .0018, .0018, 'alloy', ALLOY, .0008)
                    else:
                        k.sheet(rect(a, y0, b, y1), 0, 'dark', SLATE)
                        for y in (.42, 1.20, 1.98):           # stiffeners pressed into the back
                            k.slab((a + .05, y - .035, -.001), (b - .05, y + .035, .006), 'dark', IRON_, .004)
            lead = s * .0022
            k.box((lo, y0, -face + .0015), (hi, y1, -back - .0015), 'alloy', GUN, only=['+y', '-y', '+x' if s > 0 else '-x'])
            # the edges that meet: a rubber nose on one, a hollow for it in the other
            k.box((lead, y0, -face + .003), (lead + s * .0005, y1, -back - .003), 'dark', GRAPHITE, only=['-x' if s > 0 else '+x'])
            if s > 0:
                k.rope([(lead - s * .0010, y0 + .002, -mid), (lead - s * .0010, y1 - .004, -mid)], .0062, 'seal', RUBBER, 14)
            else:
                for z in (-.0105, .0105):
                    k.box((lead - .001, y0, -mid + z - .0018), (lead + .0016, y1, -mid + z + .0018), 'seal', RUBBER)
            # shoes in the groove
            for x in (s * .110, s * .545):
                k.slab((x - .036, -.0085, -mid - .0029), (x + .036, .0085, -mid + .0029), 'plastic', (.55, .53, .47), .0009)
                k.slab((x - .046, .0045, -mid - .010), (x + .046, .0085, -mid + .010), 'steel', GUN, .0008)


def sorted_box(x0, y0, x1, y1):
    return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)


def button(k, x, y, z, name, on=False, r=.0185):
    """A round key one can feel: a turned collar, a glowing gap, a dished cap with its sign."""
    k.turned((x, y, z), [(r + .0095, 0), (r + .0095, .0022), (r + .0080, .0036), (r + .0040, .0036), (r + .0030, .0026), (r + .0030, -.003)], 'steel', GUN, 48, (0, 0, 1))
    k.sheet(circle(x, y, r + .0030, 48), z + .0006, 'signal', tuple(v * (.95 if on else .30) for v in ICE), [circle(x, y, r + .0004, 48)])
    k.turned((x, y, z), [(r, -.002), (r, .0046), (r - .0012, .0058), (r - .0035, .0060), (r * .5, .0050), (0, .0046)], 'dark', GRAPHITE, 48, (0, 0, 1))
    h = r * .70
    k.picture(x - h, y - h, x + h, y + h, z + .0062, page(name), gain=.9 if on else .55)


def post(k, u):
    """Call plate beside the door."""
    with k.behind(0):
        x, y = -u, 1.18
        o = rounded(x - .055, y - .125, x + .055, y + .125, .014, 6)
        k.sheet(offset(o, -.0035), .0003, 'dark', INK)
        k.plate(o, .0085, .0085, 'dark', GRAPHITE, .0025)
        k.plate(offset(o, .007), .0092, .002, 'alloy', GUN, .0008)
        k.plate(rounded(x - .036, y + .030, x + .036, y + .098, .006, 5), .0098, .002, 'gloss', INK, .0006)
        # an arrow: the ring is the top of the line, one can only go down
        k.sheet([(x - .013, y + .073), (x, y + .050), (x + .013, y + .073), (x + .0085, y + .073), (x, y + .058), (x - .0085, y + .073)], .0100, 'signal', tuple(v * .8 for v in ICE))
        button(k, x, y - .045, .0092, 'car.a', True, .0205)
        for a, b in ((-.045, -.115), (.045, -.115), (-.045, .115), (.045, .115)):
            k.screw(x + a, y + b, .0092, .0026)
        k.anchor('landing.call', at=(x, y - .045, .012))


def plate(k):
    """Which car this is, in the head of the frame."""
    with k.behind(0):
        y = HEAD + .098
        k.plate(rounded(-.150, y - .026, .150, y + .026, .008, 5), .0200, .0022, 'gloss', INK, .0008)
        k.picture(-.096, y - .024, .096, y + .024, .0202, page('plate.lift'), gain=.5)
        k.anchor('plate.lift', at=(0, y, .0205), size=[.192, .048])
