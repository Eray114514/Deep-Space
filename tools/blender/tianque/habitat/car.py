"""The car of the lift: one shell, drawn round from the glass on the left past the door to
the glass on the right without a corner in it, and a wall of glass that bows out into the
shaft. The corridor's two enamels and its handrail go on in here; light comes from behind
the top of the shell and lies on the ceiling. People stand in it for twelve seconds.
"""
import landing
from fittings import BONE, FACE, GROOVE, LOW, ON, RUST, SOFT_WHITE, STONE, TOE
from joinery import *
from landing import CAST, DEEP, WORN, mouth

A, H = CAR_HALF, CAR_H
F, B = CAR_FRONT, CAR_BACK
HEAD = DOOR_HEAD
ROUND = .26                                # the corners beside the door
TOP = 2.325                                # where the shell ends and the light begins
CASE = .092                                # the casting of the door reaches this far
JAMB = .932                                # edge of the glass
EDGE_W, BOW = B - .034, .150               # where the glass meets the jambs, how far it bows out
SEAT = (LOW + GROOVE) / 2                  # height of the handrail


def build(k):
    k.group = 'Car'
    for s in (-1, 1):
        side(k, s)
        jamb(k, s)
    door(k)
    glass(k)
    floor(k)
    ceiling(k)
    landing.sill(k, F + .002, CAR_DOOR[0], CAR_DOOR[1], SILL_GAP[0])
    landing.leaves(k, 'CarDoor', CAR_DOOR[1], CAR_DOOR[0], -1)
    k.anchor('car.floor', at=(0, 0, -(F + B) / 2), look=(0, 0, -1))
    k.anchor('car.over', at=(0, 2.268, -F + .03))
    # light of the shaft as the bake knows it: an even glow behind the glass
    with k.lit('Car.glass'):
        k.lamp((0, 1.25, -(B - .70)), (0, 0, -1), (1, 1, 1), 26, 2.1, 2.6, 170)


# ---------------------------------------------------------------- the line of the walls in plan: (u, w, and which way is inwards)

def flank(s):
    """From the casting of the door round the corner to the jamb of the glass."""
    line = [(u, F, 0, -1) for u in (.742, .7445, .760, A - ROUND)]       # (the light beside the casting needs its rows)
    line += [(A - ROUND + ROUND * math.sin(t), F - ROUND + ROUND * math.cos(t), -math.sin(t), -math.cos(t)) for t in np.linspace(0, math.pi / 2, 9)[1:]]
    line += [(A, w, -1, 0) for w in np.linspace(F - ROUND, B + .096, 9)[1:]]
    return line if s > 0 else [(-u, w, -nu, nw) for u, w, nu, nw in reversed(line)]


def round_all():
    """The whole of it, from glass to glass, over the door."""
    return flank(-1) + [(u, F, 0, -1) for u in np.linspace(-.742, .742, 7)[1:-1]] + flank(1)


def bow(edge=JAMB, at=EDGE_W, n=20):
    """The glass in plan, as someone who looks out of it has it from left to right."""
    r = (edge ** 2 + BOW ** 2) / (2 * BOW)
    t = math.asin(edge / r)
    return [(r * math.sin(a), at + (r - BOW) - r * math.cos(a), -math.sin(a), math.cos(a)) for a in np.linspace(t, -t, n + 1)]


def skin(k, line, rows, fin, cols):
    """A surface over that line: rows are (how far inwards, height), from below; seen from inside."""
    n = len(line)
    pts = [(u + nu * d, y, -(w + nw * d)) for d, y in rows for u, w, nu, nw in line]
    faces, tone = [], []
    for j in range(len(rows) - 1):
        col = cols[j] if isinstance(cols, list) else cols
        if col is None:
            continue
        for i in range(n - 1):
            faces.append((j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i)); tone.append(col)
    with k.whole():
        k.mesh(pts, faces, fin, tone)


def panel(k, line, y0, y1, col):
    """One sheet of composite; its edges are rounded, its cut is dark."""
    b = .0035
    mid = list(np.linspace(y0 + b, y1 - b, max(1, math.ceil((y1 - y0) / .17)) + 1))
    rows = [(-.030, y0), (FACE - b, y0), (FACE - b * .3, y0 + b * .3), *[(FACE, y) for y in mid], (FACE - b * .3, y1 - b * .3), (FACE - b, y1), (-.030, y1)]
    k.new()
    with k.along('y'):
        skin(k, line, rows, 'panel', [INK, col, col, *[col] * (len(mid) - 1), col, col, INK])


def side(k, s):
    line = flank(s)
    skin(k, line, [(-.050, -.004), (-.028, 0), (-.028, TOE + .01), (-.05, TOE + .01)], 'dark', INK)
    panel(k, line, TOE, LOW, STONE)
    panel(k, line, GROOVE, TOP, BONE)
    # the handrail in the gap between the two
    skin(k, line, [(-.050, LOW - .012), (-.050, GROOVE + .012)], 'dark', INK)
    skin(k, line, [(-.0045 - .0130 * math.cos(t), SEAT - .0165 * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 19)], 'plastic', (.120, .114, .104))
    with (k.rightward(A) if s > 0 else k.leftward(-A)):
        a, b = (-F + ROUND, -B - .12) if s > 0 else (B + .12, F - ROUND)
        for x in np.linspace(a, b, 7)[1::2]:
            k.slab((x - .030, SEAT - .0085, -.052), (x + .030, SEAT + .0085, -.008), 'dark', GRAPHITE, .003)
        # a line of light at the foot, as in the corridor
        with k.lit('Car.lamp'), k.frame((0, TOE - .0015, 0), (1, 0, 0), (0, 0, 1)):
            k.sheet(rect(a, -.017, b, -.005), 0, 'lamp', tuple(c * .30 for c in SOFT_WHITE))
            k.lamp(((a + b) / 2, -.011, .003), (0, .75, 1), SOFT_WHITE, 1.1 * (b - a), b - a - .06, .010, 150)
        if s > 0:
            operating(k, -F + ROUND + .165)


def jamb(k, s):
    """What holds the glass at its sides: a casting that leads the eye from the wall out to it."""
    sec = [(A + .078, B + .0945), (A - .018, B + .0945), (A - .022, B + .0905), (A - .022, B + .034), (A - .026, B + .027), (JAMB + .010, B - .016), (JAMB + .003, B - .020), (JAMB + .003, EDGE_W - .030)]
    cols = [CAST, WORN, CAST, WORN, CAST, WORN, DEEP]
    if s < 0:
        sec, cols = [(-u, w) for u, w in reversed(sec)], cols[::-1]
    n = len(sec)
    k.new()
    for (i, col), ys in ((v, (0, H)) for v in enumerate(cols)):
        (u0, w0), (u1, w1) = sec[i], sec[i + 1]
        k.mesh([(u0, ys[0], -w0), (u1, ys[0], -w1), (u1, ys[1], -w1), (u0, ys[1], -w0)], [(0, 1, 2, 3)], 'coat', col)
    # the shoe on the rail of the shaft, as one sees it through the glass
    for y in (.42, 2.02):
        k.slab((s * 1.13, y - .11, -B + .16), (s * 1.33, y + .11, -B + .30), 'dark', GRAPHITE, .014)
        k.box((s * .98, y - .035, -B + .10), (s * 1.20, y + .035, -B + .20), 'dark', GRAPHITE)


def door(k):
    """The same octagon as outside, lighter: the wall, a casting in it, the splay to the leaves."""
    back = CAR_DOOR[0] - F                                    # how far behind the wall the leaves stand
    sec = [(CASE, -.03), (CASE, .0225), (CASE - .004, .0265), (.050, .0265), (.0455, .0235), (.0110, -.0260), (.0035, -.0295), (0, -.0335), (0, -.0500), (.003, -.0530), (.026, -.0540), (.026, -.0690), (.026, -back + .002)]
    tone = [CAST, WORN, CAST, WORN, CAST, WORN, WORN, CAST, WORN, DEEP, None, DEEP]
    with k.ahead(F):
        with k.whole():
            for a, b, col in zip(sec, sec[1:], tone):
                if col:
                    landing.sweep(k, a, b, 'coat', col)
        with k.lit('Car.lamp'):
            a, b = sec[10], sec[11]
            landing.sweep(k, a, b, 'lamp', tuple(c * .28 for c in SOFT_WHITE))
            p = mouth(.026, .05)
            for (x0, y0), (x1, y1) in zip(p, p[1:]):
                p0, p1 = np.array([x0, y0]), np.array([x1, y1])
                long = float(np.linalg.norm(p1 - p0)); way = (p1 - p0) / long
                with k.frame((*((p0 + p1) / 2), (a[1] + b[1]) / 2), (*way, 0), (0, 0, 1)):
                    k.lamp((0, 0, .003), (0, -.45, 1), SOFT_WHITE, .60 * long, long - .04, .012, 165)
        m = mouth(CASE)
        k.plate([m[1], m[2], m[3], m[4], (m[4][0], TOP), (m[1][0], TOP)], FACE, .030, 'panel', BONE, .0035, edge=('dark', INK))
        k.sheet([(-A, 0), *[(x, y) for x, y in mouth(.03)], (A, 0), (A, TOP), (-A, TOP)], -.045, 'dark', INK)
    # beyond the car's own leaves: its front face as the gap shows it
    with k.behind(SILL_GAP[0] - .004):
        k.sheet([(-1.30, 0), *mouth(.004), (1.30, 0), (1.30, HEAD + .24), (-1.30, HEAD + .24)], 0, 'dark', GRAPHITE)
        for (x0, y0), (x1, y1) in zip(mouth(.004), mouth(.004)[1:]):
            k.mesh([(x0, y0, 0), (x1, y1, 0), (x1, y1, -.012), (x0, y0, -.012)], [(0, 1, 2, 3)], 'dark', GRAPHITE)


def operating(k, x):
    """One pane on the wall, by the door: where it is, and under that the two places one can go."""
    y0, y1, w = 1.085, 1.625, .096
    z = FACE
    o = rounded(x - w, y0, x + w, y1, .012, 6)
    k.sheet(offset(o, -.0026), z + .0005, 'dark', INK)
    k.plate(o, z + .0042, .0040, 'gloss', INK, .0018)
    f = z + .0042 + ON
    k.picture(x - .084, 1.372, x + .084, 1.6072, f, page('car'), gain=.85)
    k.anchor('car.screen', at=(x, 1.49, f), size=[.168, .2352])
    for name, y, on in (('car.b', 1.285, True), ('car.a', 1.165, False)):
        k.picture(x - .040, y - .040, x + .040, y + .040, f, page(name), gain=.9)
        ring = rounded(x - .084, y - .052, x + .084, y + .052, .008, 5)
        k.sheet(ring, f, 'signal', tuple(c * (.34 if on else .12) for c in ICE), [offset(ring, .0011)])
        k.anchor('car.button.' + ('ring' if on else 'a01'), at=(x, y, f + .002))


def glass(k):
    """Floor to ceiling, one pane; a low sill and a rail across it."""
    line = bow()
    k.new()
    skin(k, line, [(0, .030), (0, H - .030)], 'glass', (.02, .026, .028))
    sill = [(.060, 0), (.060, .026), (.056, .031), (.010, .036), (.006, .034), (.006, .020)]
    skin(k, line, sill, 'coat', [CAST, WORN, CAST, WORN, DEEP])
    skin(k, line, [(.006, H - .012), (.006, H - .022), (.012, H - .026), (.052, H - .026), (.056, H - .020), (.056, H)][::1], 'coat', [DEEP, WORN, CAST, WORN, CAST])
    bar = [(u, SEAT, -w) for u, w, *_ in bow(JAMB + .012, B + .020, 16)]
    k.rope(bar, .0115, 'alloy', (.150, .148, .142), 18)
    for p, q in ((bar[0], bar[1]), (bar[-1], bar[-2])):
        p, q = np.array(p), np.array(q); d = (q - p) / np.linalg.norm(q - p)
        k.turned(tuple(p - d * .012), [(.021, 0), (.021, .018), (.0185, .0225), (.0120, .0235)], 'dark', CAST, 26, tuple(d))


def ground(d=0.0, out=0.0):
    """The floor's outline, counter-clockwise from above, drawn in by d."""
    walls = [(u + nu * d, w + nw * d) for u, w, nu, nw in round_all()]
    pane = [(u + nu * (d + out), w + nw * (d + out)) for u, w, nu, nw in bow()]
    return pane[::-1][::-1] + walls


def floor(k):
    o = ground(-.03, .03 + .02)[::-1]
    i0, i1 = ground(.105, -.03)[::-1], ground(.1095, -.03)[::-1]
    with k.level(0):
        k.sheet(o, 0, 'floor', (.070, .073, .077), [i0])
        k.sheet(i0, -.0006, 'dark', INK)
        k.new()
        k.sheet(i1, .0002, 'floor', (.078, .081, .085))


def ceiling(k):
    line = round_all()
    # the light lies behind the top of the shell and shines on the cove over it
    rows = [(-.062, TOP - .030), *[(-.062 + .150 * (1 - math.cos(t)), TOP + (H - TOP) * math.sin(t)) for t in np.linspace(0, math.pi / 2, 10)]]
    skin(k, line, rows, 'panel', tuple(v * 1.12 for v in BONE))
    skin(k, line, [(-.020, TOP - .014), (-.062, TOP - .014)], 'dark', INK)
    with k.lit('Car.lamp'):
        skin(k, line, [(-.024, TOP - .012), (-.054, TOP - .012)], 'lamp', tuple(c * 1.0 for c in SOFT_WHITE))
        for frame, a, b, power in ((k.rightward(A), -F + ROUND, -B - .10, 15), (k.leftward(-A), B + .10, F - ROUND, 15), (k.ahead(F), -.74, .74, 11)):
            with frame:
                k.lamp(((a + b) / 2, TOP - .008, -.038), (0, 1, .55), SOFT_WHITE, power, b - a, .024, 165)
    flat = [(u + nu * .088, w + nw * .088) for u, w, nu, nw in line] + [(u, w) for u, w, *_ in bow()]
    with k.under(H):                                          # Y = -w
        o = [(u, -w) for u, w in flat]
        hatch = rounded(-.34, 1.10, .34, 1.78, .05, 6)
        slots = [slot(-.34, .34, y, .005, 5) for y in (.92, .945, 1.935, 1.96)]
        k.sheet(o, 0, 'panel', tuple(v * 1.12 for v in BONE), [hatch, *slots])
        for s in (-1, 1):                                     # over the jambs, where the cove has ended
            k.sheet([(s * u, -w) for u, w in ((A - .088, B + .096), (A + .078, B + .096), (A + .078, EDGE_W), (JAMB, EDGE_W))][::-s], 0, 'panel', tuple(v * 1.12 for v in BONE))
        k.sheet(offset(hatch, -.002), -.004, 'dark', INK)
        k.new(); k.sheet(offset(hatch, .0028), 0, 'panel', tuple(v * 1.12 for v in BONE))
        for h in slots:
            k.sheet(offset(h, -.001), -.006, 'void', INK)
