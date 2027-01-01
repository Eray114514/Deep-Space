"""The corridor of the ring: three stretches with a bend of six degrees between them,
each hidden in a rib that reads as a door frame. Cool, quiet, a little worn; other
people live behind the other doors."""
import keeps
from joinery import *

H, W = CORRIDOR_H, CORRIDOR_W
JOINT = .006
DADO, RAIL = .11, .98
GUARD = .11                                # the rib covers this much of a stretch on either side of a bend


def build(k):
    k.group = 'Hall'
    stretch(k, RIGHT[0] + .19, RIGHT[1] - .15, [(CABIN_DOOR[0], 'plate.cabin', True)], 0)
    with bent(k, 1):
        length = RIGHT[2] - RIGHT[1]
        stretch(k, .15, length, [(1.95, 'plate.next', False)], 1)
        bulkhead(k, length, 1)
        with k.at(1.52, 0, -(W - .17), ry=math.radians(84)):
            shoes(k)
    with bent(k, -1):
        length = LEFT[0] - LEFT[1]
        stretch(k, -length, -.15, [(-2.05, 'plate.left', False)], 2)
        bulkhead(k, -length, -1)
        parcel(k, -1.24, W - .20)
    for u, a, wide in ((RIGHT[1], BEND / 2, .21), (LEFT[0] - .0, -BEND / 2, .21)):
        with k.frame((u, 0, 0), (math.cos(math.radians(a)), 0, math.sin(math.radians(a))), (0, 1, 0)):
            rib(k, 0, wide)
    with k.at(RIGHT[0], 0, 0):
        rib(k, .06, .15)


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


def wall_sheets(k, runs, y0, y1, col, z=0.0, grain='y'):
    with k.along(grain):
        for i, (a, b) in enumerate(runs):
            tone = col[i % len(col)] if isinstance(col, list) else col
            k.plate(offset(rect(a, y0, b, y1), JOINT / 2), z, .020, 'panel', tone, .0022, edge=('dark', SLATE))


def stretch(k, a, b, doors, seed):
    half, head = CABIN_DOOR[1], CABIN_DOOR[2]
    # ---- floor: a poured field between two dark borders, a metal line between them
    with k.level(0):
        for w0, w1, col in ((.0, .27, FLOOR_DARK), (.282, W - .282, FLOOR), (W - .27, W + .02, FLOOR_DARK)):
            for p, q in cells(a, b, [], 3.0):
                k.new()
                k.sheet(rect(p + .001, w0, q - .001, w1), 0, 'floor', col)
                k.box((p - .001, w0, -.004), (p + .001, w1, -.003), 'dark', INK, only=['+z'])
        for w in (.270, W - .282):
            k.sheet(rect(a, w, b, w + .012), .0004, 'alloy', GUN)
    # ---- outer wall, with the doors
    with k.ahead(W):
        stops = [e for c, *_ in doors for e in (c - half - .075, c + half + .075)]
        runs = cells(a, b, stops, 1.25)
        between = [(p, q) for p, q in runs if not any(p > c - half - .09 and q < c + half + .09 for c, *_ in doors)]
        wall_sheets(k, between, DADO, RAIL, ASH)
        wall_sheets(k, between, RAIL + .030, 2.30, FROST)
        wall_sheets(k, [(c - half - .075, c + half + .075) for c, *_ in doors], head + .075, 2.30, FROST)
        holes = [rect(c - half - .001, 0, c + half + .001, head + .001) for c, *_ in doors]
        k.sheet(rect(a, 0, b, H), -.021, 'dark', INK, holes)
        for p, q in merge(between):
            skirt(k, p, q)
            grip(k, p + .10, q - .10)
        for c, name, own in doors:
            doorset(k, c, name, own)
        # where the wall meets the ceiling
        k.section([(2.306, -.02), (2.306, .010), (2.312, .016), (2.330, .016), (2.336, .010), (2.336, -.02)], a, b, 'dark', GRAPHITE, caps=False)
    # ---- inner wall: closed, with what the ring needs behind it
    with k.behind(0):
        runs = cells(-b, -a, [], 1.50)
        wall_sheets(k, runs, DADO, RAIL, ASH)
        wall_sheets(k, runs, RAIL + .030, 2.14, FROST)
        k.sheet(rect(-b, 0, -a, H), -.021, 'dark', INK)
        skirt(k, -b, -a); grip(k, -b + .10, -a - .10)
        cove(k, -b, -a)
        i = min(1, len(runs) - 1)
        hatch(k, (runs[i][0] + runs[i][1]) / 2 + .18, seed)
        grille(k, (runs[0][0] + runs[0][1]) / 2, .26)
    ceiling(k, a, b)


def merge(runs):
    out = []
    for p, q in runs:
        if out and abs(out[-1][1] - p) < 1e-6:
            out[-1] = (out[-1][0], q)
        else:
            out.append((p, q))
    return out


def skirt(k, a, b):
    """A coved foot of dark rubber: the machine that washes the floor runs along it."""
    sec = [(0, -.02), (0, .016), *[(.016 - .016 * math.cos(math.radians(t)) + .0, .016 * math.sin(math.radians(90 - t)) * 1.0 + .0) for t in (30, 60)], (.030, .0010), (DADO - .008, .0010), (DADO - .006, -.001), (DADO - .006, -.02)]
    k.section(sec, a, b, 'seal', (.030, .031, .033))


def grip(k, a, b):
    """The rail one's hand follows: an oval bar held off the wall, over a dark groove."""
    if b - a < .3:
        return
    k.box((a - .10, RAIL + .003, -.0195), (b + .10, RAIL + .027, -.019), 'dark', INK, only=['+z'])
    y, z = RAIL + .015, .052
    sec = [(y + .0165 * math.sin(t), z + .0095 * math.cos(t)) for t in np.linspace(0, 2 * math.pi, 21)[:-1]]
    with k.along('x'):
        k.section(sec, a + .012, b - .012, 'alloy', ALLOY, caps=False)
        for x, s in ((a + .012, -1), (b - .012, 1)):
            k.slab((x - (.014 if s < 0 else 0), y - .0165, z - .0095), (x + (.014 if s > 0 else 0), y + .0165, z + .0095), 'dark', GRAPHITE, .006, 3)
    n = max(2, round((b - a) / .95) + 1)
    for i in range(n):
        x = a + .10 + (b - a - .20) * i / (n - 1)
        k.slab((x - .013, y - .0062, -.019), (x + .013, y + .0062, z - .004), 'dark', GRAPHITE, .0028)


def cove(k, a, b):
    """The upper edge of the inner wall leans out and hides the light that washes ceiling and wall."""
    sec = [(2.146, -.02), (2.146, .004), (2.150, .008), (2.215, .112), (2.222, .117), (2.250, .117), (2.255, .112), (2.255, .104), (2.226, .100), (2.200, .030), (2.200, -.02)]
    with k.along('x'):
        k.section(sec, a, b, 'panel', FROST)
    with k.lit('Hall.lamps'):
        k.quad((a + .02, 2.2035, .036), (b - .02, 2.2035, .036), (b - .02, 2.2195, .078), (a + .02, 2.2195, .078), 'lamp', tuple(c * .30 for c in COOL_WHITE))
        n = max(1, round((b - a) / 2))
        for i in range(n):
            p, q = a + (b - a) * i / n, a + (b - a) * (i + 1) / n
            k.lamp(((p + q) / 2, 2.216, .060), (0, 1, .12), COOL_WHITE, 2.1 * (q - p), q - p - .04, .05, 165)


COOL_WHITE = (.93, .97, 1.0)


def ceiling(k, a, b):
    with k.under(H):                                         # Y = -w
        lamp0, lamp1 = -2.02, -1.88
        for y0, y1, col in ((-W, lamp0 - .012, FROST), (lamp1 + .012, -.02, FROST)):
            for i, (p, q) in enumerate(cells(a, b, [], 1.5)):
                k.plate(offset(rect(p, y0, q, y1), JOINT / 2), 0, .012, 'panel', col, .002)
        k.sheet(rect(a, -W, b, 0), -.0125, 'dark', INK, [rect(a + .05, lamp0, b - .05, lamp1)])
        # one line of light near the doors, in short lengths with a dark bar between them
        k.band(rect(a + .05, lamp0, b - .05, lamp1), rect(a + .05, lamp0 + .012, b - .05, lamp1 - .012), 0, -.040, 'dark', SLATE)
        with k.lit('Hall.lamps'):
            # every other length burns: the corridor goes by in pools of light
            for i, (p, q) in enumerate(cells(a + .05, b - .05, [], .95)):
                on = i % 2 == 0
                if on:
                    k.sheet(rect(p + .012, lamp0 + .012, q - .012, lamp1 - .012), -.040, 'lamp', tuple(c * .9 for c in COOL_WHITE))
                    k.lamp(((p + q) / 2, (lamp0 + lamp1) / 2, -.034), (0, 0, 1), COOL_WHITE, 7.6 * (q - p), q - p - .03, .11, 130)
                else:
                    k.sheet(rect(p + .012, lamp0 + .012, q - .012, lamp1 - .012), -.030, 'dark', SLATE)
                k.sheet(rect(p - .012, lamp0, p + .012, lamp1), -.0385, 'dark', GRAPHITE)
        # a track for the carts of the cleaners, and the heads of the sprinklers
        for y in (-.98, -1.04):
            k.box((a, y - .004, -.0125), (b, y + .004, .0008), 'dark', GRAPHITE, only=['+z', '+y', '-y'])
        for p, q in cells(a, b, [], 2.4):
            k.turned(((p + q) / 2 + .2, -1.01, 0), [(.030, 0), (.030, .003), (.021, .006), (.011, .007), (.010, .020), (.016, .024), (.016, .0255), (0, .0255)], 'alloy', GUN, 28, (0, 0, 1))


def rib(k, x, half):
    """The frame of the ring: deep, dark, with one thin line of light on its inner edge."""
    t = .150
    # section across the rib: (how far it stands into the corridor, along the corridor)
    sec = [(-.06, -half), (t - .035, -half), (t - .008, -half + .030), (t, -half + .042), (t, -.012), (t - .010, -.010), (t - .010, .010), (t, .012), (t, half - .042), (t - .008, half - .030), (t - .035, half), (-.06, half)]
    cols = [SLATE, GRAPHITE, GRAPHITE, IRON_, INK, None, INK, IRON_, GRAPHITE, GRAPHITE, SLATE]
    with k.whole():
        for i, ((d0, a0), (d1, a1)) in enumerate(zip(sec, sec[1:])):
            p, q = gate(d0), gate(d1)
            m = len(p)
            pts = [(x + a0, y, -w) for w, y in p] + [(x + a1, y, -w) for w, y in q]
            faces = [(j, m + j, m + j + 1, j + 1) for j in range(m - 1)]
            if cols[i] is None:
                with k.lit('Hall.lamps'):
                    k.mesh(pts, faces, 'lamp', tuple(c * .16 for c in COOL_WHITE))
            else:
                k.mesh(pts, faces, 'dark', cols[i])
    # screws along the uprights, a threshold plate in the floor
    for y in (.30, 1.10, 1.90):
        for w, s in ((t, 1), (W - t, -1)):
            for a in (-half + .075, half - .075):
                with k.frame((x + a, y, -w), (0, 1, 0), (1 * s, 0, 0)):
                    k.screw(0, 0, .0004, .0065)
    with k.level(0, x):
        k.plate(rect(-half - .02, .0, half + .02, W), .0022, .0022, 'dark', SLATE, .0012, steps=1)
        for a in (-half + .02, half - .02):
            k.sheet(rect(a - .004, 0, a + .004, W), .0026, 'alloy', GUN)


IRON_ = (.066, .070, .076)


def gate(d, r=.17):
    """Inner line of a rib that stands d into the corridor: floor, corner, ceiling, corner, floor. (w, y)"""
    top, lo, hi = H - d * .62, d, W - d
    out = [(lo, 0), (lo, top - r)]
    out += [(lo + r - r * math.cos(math.radians(a)), top - r + r * math.sin(math.radians(a))) for a in (18, 36, 54, 72)] + [(lo + r, top)]
    return out + [(W - w, y) for w, y in reversed(out)]


def doorset(k, c, name, own):
    """Frame, name plate and pad of a cabin. A neighbour's door is shut for good."""
    half, head = CABIN_DOOR[1], CABIN_DOOR[2]
    a, b, t = c - half, c + half, .068
    hole = rect(a, -.01, b, head)
    out = [(a - t, 0), (b + t, 0), (b + t, head + t), (a - t, head + t)]
    # an architrave of two steps, open at the floor
    for x0, x1 in ((a - t, a), (b, b + t)):
        k.slab((x0, 0, -.02), (x1, head + t, .012), 'dark', GRAPHITE, .0030, 3, skip=('-y',))
    k.slab((a, head, -.02), (b, head + t, .012), 'dark', GRAPHITE, .0030, 3)
    k.sheet(rect(a - t + .012, head + t - .020, b + t - .012, head + t - .017), .0123, 'dark', INK)
    if not own:
        z = -.128
        for x0, x1, key in ((a - .001, a, '+x'), (b, b + .001, '-x')):
            k.box((x0, 0, z - .03), (x1, head, -.019), 'dark', SLATE, only=[key])
        k.box((a, head, z - .03), (b, head + .001, -.019), 'dark', SLATE, only=['-y'])
        k.box((a, 0, z - .03), (b, .0045, .0), 'alloy', GUN, only=['+y', '+z'])
        px = a + .093
        pull = rounded(px - .016, .93, px + .016, 1.19, .0159, 8)
        k.slab((a - .0, .010, z - .012), (a + .006, head, z + .004), 'seal', RUBBER, .002)
        with k.along('y'):
            k.plate(rect(a + .007, .010, b, head - .002), z, .02, 'panel', ASH, .0015, [pull])
        k.finger(px - .016, .93, px + .016, 1.19, z, .016, col=INK)
        for y in (.34, 1.62):
            k.sheet(rect(a + .012, y - .0015, b - .004, y + .0015), z + .0003, 'dark', INK)
        k.plate(rect(a + .012, .016, b - .004, .16), z + .0012, .0012, 'alloy', GUN, .0005)
        k.sheet(rect(a - .02, -.01, b + .02, head + .02), z - .031, 'void', INK)
    # a small warm lamp in the head of the frame: somebody lives here
    with k.lit('Hall.lamps'), k.frame((c, head - .0005, .0), (1, 0, 0), (0, 0, 1)):
        k.sheet(rounded(-.16, -.052, .16, -.036, .0079, 6), .0004, 'lamp', tuple(v * .8 for v in WARM))
        k.lamp((0, -.044, .004), (0, .10, 1), WARM, 3.2 if own else 1.7, .30, .014, 150)
    # name plate, and a pad with a ring that glows
    x, y = b + t + .115, 1.53
    k.plate(rounded(x - .083, y - .043, x + .083, y + .043, .008, 5), .0075, .0075, 'gloss', INK, .0016)
    k.picture(x - .079, y - .0395, x + .079, y + .0395, .0077, page(name), gain=.42)
    k.anchor(name, at=(x, y, .008), size=[.158, .079])
    y = 1.22
    k.plate(rounded(x - .036, y - .052, x + .036, y + .052, .010, 6), .0070, .0070, 'dark', GRAPHITE, .0018)
    k.sheet(circle(x, y + .012, .0190, 40), .00725, 'gloss', INK)
    k.sheet(circle(x, y + .012, .0232, 40), .00735, 'signal', tuple(v * (.55 if own else .16) for v in ICE), [circle(x, y + .012, .0218, 40)])
    for i in range(3):
        k.sheet(slot(x - .012, x + .012, y - .024 - i * .006, .0013, 5), .0073, 'void', INK)


def hatch(k, x, seed):
    """A flush service panel: a quarter turn lock at each corner, a printed number."""
    y0, y1, w = 1.18, 1.86, .40
    o = rounded(x - w / 2, y0, x + w / 2, y1, .016, 5)
    k.sheet(offset(o, -.0045), .0003, 'dark', INK)
    k.plate(o, .0016, .0016, 'panel', FROST, .0010)
    for px, py in ((x - w / 2 + .030, y0 + .030), (x + w / 2 - .030, y0 + .030), (x - w / 2 + .030, y1 - .030), (x + w / 2 - .030, y1 - .030)):
        k.turned((px, py, .0016), [(.0105, 0), (.0105, .0012), (.0095, .0018), (0, .0018)], 'steel', GUN, 26, (0, 0, 1))
        k.box((px - .0072, py - .0011, .0034), (px + .0072, py + .0011, .00355), 'void', INK, only=['+z'])
    k.text(('H3-07', 'H3-09', 'H3-04')[seed % 3], .020, 'print', (.16, .17, .18), font='light', x=x - w / 2 + .030, y=y0 + .062, z=.0017)


def grille(k, x, y):
    holes = [slot(x - .17, x + .17, y + i * .017, .0040, 6) for i in range(8)]
    o = rounded(x - .20, y - .022, x + .20, y + .141, .012, 5)
    k.plate(o, .0022, .0022, 'dark', SLATE, .0008, holes, steps=1)
    k.sheet(offset(o, .002), .0002, 'void', INK)


def bulkhead(k, x, side):
    """The pressure door that shuts the stretch, and the lit passage one sees through its light."""
    with (k.rightward(x) if side > 0 else k.leftward(x)):
        lo, hi = (-W, 0) if side > 0 else (0, W)
        m = (lo + hi) / 2
        a, b, head = m - .66, m + .66, 2.14
        door = cut(a, .02, b, head, .20)
        k.plate(rect(lo, 0, hi, H), .02, .10, 'panel', ASH, .003, [offset(door, -.16)])
        # collar in three steps
        with k.whole():
            for (d0, z0), (d1, z1), col in (((.16, .02), (.16, .075), SLATE), ((.16, .075), (.145, .090), IRON_), ((.145, .090), (.045, .090), IRON_), ((.045, .090), (.030, .075), GRAPHITE), ((.030, .075), (.030, -.02), GRAPHITE), ((.030, -.02), (.0, -.035), INK)):
                k.band(offset(door, -d0), offset(door, -d1), z0, z1, 'dark', col)
        for px, py in [(a - .095, y) for y in (.35, .95, 1.55)] + [(b + .095, y) for y in (.35, .95, 1.55)] + [(m - .36, head + .095), (m + .36, head + .095)]:
            k.turned((px, py, .090), [(.017, 0), (.017, .004), (.0145, .007), (0, .007)], 'steel', GUN, 6, (0, 0, 1))
        light = rounded(m - .15, 1.36, m + .15, 1.80, .070, 7)
        k.plate(door, -.030, .06, 'panel', FROST, .006, [offset(light, -.040)])
        k.band(offset(light, -.040), offset(light, -.012), -.030, -.012, 'dark', GRAPHITE); k.band(offset(light, -.012), offset(light, -.004), -.012, -.014, 'dark', GRAPHITE)
        k.band(offset(light, -.004), light, -.014, -.090, 'seal', RUBBER)
        k.sheet(offset(light, -.004), -.045, 'glass', (.02, .03, .03))
        # middle seam, latch housings, a bar one could throw by hand
        for y0, y1 in ((.02, 1.30), (1.86, head)):
            k.sheet(rect(m - .003, y0, m + .003, y1), -.0296, 'dark', INK)
        for y in (.62, 1.14):
            for s in (-1, 1):
                k.slab((m + s * .012, y - .055, -.031), (m + s * .150, y + .055, -.004), 'dark', IRON_, .005)
        k.rope([(m - .115, .72, -.006), (m - .115, .74, .026), (m - .115, 1.02, .026), (m - .115, 1.04, -.006)], .0095, 'dark', OCHRE, 14, .012)
        k.sheet(rect(a + .06, .16, b - .06, .175), -.0296, 'dark', INK)
        # beyond it
        for pts, col in (([(m - .9, 0, -2.6), (m + .9, 0, -2.6), (m + .9, 2.3, -2.6), (m - .9, 2.3, -2.6)], ASH), ([(m - .9, 0, -.12), (m - .9, 0, -2.6), (m - .9, 2.3, -2.6), (m - .9, 2.3, -.12)], FROST),
                         ([(m + .9, 0, -2.6), (m + .9, 0, -.12), (m + .9, 2.3, -.12), (m + .9, 2.3, -2.6)], FROST), ([(m - .9, 0, -.12), (m + .9, 0, -.12), (m + .9, 0, -2.6), (m - .9, 0, -2.6)], FLOOR), ([(m - .9, 2.3, -2.6), (m + .9, 2.3, -2.6), (m + .9, 2.3, -.12), (m - .9, 2.3, -.12)], ASH)):
            k.mesh(pts, [(0, 1, 2, 3)], 'panel', col)
        for y in (.95, 1.45, 1.95):
            k.box((m - .9, y, -2.595), (m + .9, y + .012, -2.590), 'dark', GRAPHITE, only=['+z'])
        with k.lit('Hall.lamps'), k.frame((m, 2.295, -1.5), (1, 0, 0), (0, 0, 1)):
            k.sheet(rect(-.55, -.09, .55, .09), 0, 'lamp', tuple(c * .8 for c in COOL_WHITE))
            k.lamp((0, 0, .01), (0, 0, 1), COOL_WHITE, 11, 1.1, .18, 165)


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
                k.sheet(rect(-a + .002, -.0012, a - .002, .0012), .0003, 'dark', (.09, .06, .035))
                k.sheet(rect(-a - .0002, -.024, a + .0002, .024), .0006, 'plastic', (.36, .28, .17))
            for s in (-1, 1):
                with k.frame((s * (a + .0004), 0, 0), (0, 0, -s), (0, 1, 0)):
                    k.sheet(rect(-.024, h - .062, .024, h), .0002, 'plastic', (.36, .28, .17))
            k.picture(-.135, .085, .035, .198, d + .0009, page('parcel'), fin='photo')
            k.anchor('parcel', at=(0, h / 2, d), look=(0, 0, 1))
