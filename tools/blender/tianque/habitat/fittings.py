"""What the corridor is put together from: shells that run from the rail up and over into
the ceiling in one piece, plain panels below them, the handrail in the gap between the
two, ribs, one air grille, one hatch, door leaves, lit signs. hall.py and lobby.py set
them out. Few parts, large ones, and every edge a real one: the eye should run along the
corridor to the door at its end and only find out from close by how it is made.

A wall is drawn in its own frame: X along it, Y up, Z out into the corridor, nought at
the wall line of the plan. `a`, `b` are the ends of a bay, the flanks of two ribs.
"""
from contextlib import nullcontext

from joinery import *

W = CORRIDOR_W
HY, HR = 2.19, .27                         # where the wall ends and the slope to the ceiling begins; its reach
TOP = HY + HR                              # the ceiling between the ribs
TOE, LOW, GROOVE = .096, .905, 1.000       # foot, top of the lower panels, end of the rail's gap
TURN = .20                                 # radius with which a wall turns into the slope
EDGE = .0025                               # half of the gap between two panels
FACE = .010                                # how far their faces stand in from the plan's wall

COOL_WHITE, NEUTRAL, SOFT_WHITE = (.93, .97, 1.0), (1, .965, .905), (1, .90, .76)
IRON_ = (.108, .107, .103)                 # cast frames
COAL = (.044, .047, .051)                  # what lies behind the panels
BONE = (.410, .392, .352)                  # enamel of the upper panels
STONE = (.262, .256, .238)                 # of the lower ones
RIB = (.205, .201, .190)                   # of the narrow ribs: a shade below the wall
RUST = (.480, .150, .030)
ON = .0014                                  # how far a print stands off: less than this and the rounding of the file swallows it


# ---------------------------------------------------------------- frames of a bay

@contextmanager
def slope(k):
    """The slanted strip over a wall, inside that wall's frame: Y runs up it, Z looks down into the corridor."""
    with k.frame((0, HY, 0), (1, 0, 0), (0, 1, 1)):
        yield


@contextmanager
def facing_down(k, y, z=0.0):
    """X stays, Y runs out of the wall, Z looks at the floor."""
    with k.frame((0, y, z), (1, 0, 0), (0, 0, 1)):
        yield


# ---------------------------------------------------------------- ribs

def gate(d):
    """Inner line of a rib that stands d into the corridor: up, over the slope, across, down. (w, y)"""
    box = [(0, -1), (W, -1), (W, HY), (W - HR, TOP), (HR, TOP), (0, HY)]
    o = offset(box, d)
    t, r = max(.03, TURN - d), .030
    return fillet([(o[5][0], 0), o[5], o[4], o[3], o[2], (o[2][0], 0)], [0, t, r, r, t, 0], 6)


def hoop(k, x, sec, fin, cols):
    """Carry a section (d, along) round the corridor. A number in place of a colour: that strip burns."""
    with k.whole():
        for (d0, a0), (d1, a1), col in zip(sec, sec[1:], cols):
            p, q = gate(d0), gate(d1)
            m = len(p)
            lamp = isinstance(col, float)
            with k.lit('Hall.lamps') if lamp else nullcontext():
                k.mesh([(x + a0, y, -w) for w, y in p] + [(x + a1, y, -w) for w, y in q], [(j, j + 1, m + j + 1, m + j) for j in range(m - 1)], 'lamp' if lamp else fin, tuple(v * col for v in NEUTRAL) if lamp else col)


def slim(k, x, half=.017, t=.026):
    """A narrow rib beside a door."""
    hoop(k, x, [(-.07, -half), (t - .005, -half), (t, -half + .005), (t, half - .005), (t - .005, half), (-.07, half)], 'panel', [RIB] * 5)


def rib(k, x, half, t=.070, col=IRON_):
    """A frame that goes all the way round, where the corridor bends or begins."""
    c, g = .022, .008
    sec = [(-.08, -half), (t - c, -half), (t, -half + c), (t, -g), (t - .014, -g), (t - .014, g), (t, g), (t, half - c), (t - c, half), (-.08, half)]
    hoop(k, x, sec, 'dark', [col, col, col, INK, INK, INK, col, col, col])


def threshold(k, x, half):
    """The same frame under one's feet: a plate with four lines milled into it."""
    with k.level(0, x):
        k.plate(rect(-half - .012, .0, half + .012, W), .0024, .0024, 'dark', IRON_, .0012, steps=1)
        for a in np.linspace(-half + .05, half - .05, 4):
            k.sheet(rect(a - .0030, .09, a + .0030, W - .09), .0024 + ON, 'dark', INK)


# ---------------------------------------------------------------- small things

def corners(x0, y0, x1, y1, d):
    return (x0 + d, y0 + d), (x1 - d, y0 + d), (x1 - d, y1 - d), (x0 + d, y1 - d)


def dished(k, hole, z, depth, fin, col, slant=.008, edge=None, lip=.0055):
    """The pressed floor of a hole in a plate; `lip` is the bevel of that plate."""
    side = edge or col
    a, b = offset(hole, slant * .45), offset(hole, slant)
    k.band(hole, a, z - lip, z - lip - (depth - lip) * .72, fin, side)
    k.band(a, b, z - lip - (depth - lip) * .72, z - depth, fin, side)
    k.sheet(b, z - depth, fin, col)
    return b


def smooth(k, x0, y0, x1, y1, z, col=BONE, depth=.030, holes=(), fin='panel', bevel=.0040, r=.006):
    """A plain panel, thick enough to show its edge."""
    with k.along('y'):
        k.plate(rounded(x0, y0, x1, y1, r, 3), z, depth, fin, col, bevel, list(holes), edge=('dark', COAL))


LEAN = math.sqrt(.5)
UP = HR / LEAN - .042                      # how far up the slope a shell reaches: beyond it lies the light


def over(y0):
    """The line a shell follows from y0 up: (y, z, how far it leans) at points along it."""
    t = TURN * math.tan(math.pi / 8)
    line = [(y, 0.0, 0.0) for y in np.linspace(y0, HY - t, max(1, math.ceil((HY - t - y0) / .24)) + 1)[:-1]] if y0 < HY - t else []
    start = math.asin(min(1, max(0, (y0 - HY + t) / TURN)))
    line += [(HY - t + TURN * math.sin(a), TURN * (1 - math.cos(a)), a) for a in np.linspace(start, math.pi / 4, 9)]
    # (close rows along its end: the light beside it falls off within a hand's breadth)
    return line + [(HY + s * LEAN, s * LEAN, math.pi / 4) for s in ((t + UP - .13) / 2, *(UP - d for d in (.13, .095, .068, .046, .029, .016, 0)))]


def shell(k, a, b, y0=GROOVE, col=BONE, hole=None, bevel=.0040, depth=.030):
    """One sheet of composite from the rail up the wall, round the turn and up the slope. `hole` lies in its flat part."""
    line = over(y0)
    rim = [(0, -depth), (0, -bevel), (bevel * .30, -bevel * .30), (bevel, 0)]
    first, last = line[0], line[-1]
    rows = [(first[0] + math.cos(first[2]) * s, first[1] + math.sin(first[2]) * s, first[2], h) for s, h in rim]
    rows += [(*v, 0) for v in line[1:-1]]
    rows += [(last[0] - math.cos(last[2]) * s, last[1] - math.sin(last[2]) * s, last[2], h) for s, h in reversed(rim)]
    ways = [(a + s, h) for s, h in rim] + [(x, 0) for x in np.linspace(a, b, max(2, math.ceil((b - a) / .28)) + 1)[1:-1]] + [(b - s, h) for s, h in reversed(rim)]
    if hole:
        x0, h0, x1, h1 = hole
        ways = sorted([v for v in ways if v[1] < 0 or v[0] in (a + bevel, b - bevel) or min(abs(v[0] - x0), abs(v[0] - x1)) > .04] + [(x0, 0), (x1, 0)], key=lambda v: (round(v[0], 7), v[1] if v[0] < (a + b) / 2 else -v[1]))
        rows = [v for v in rows if v[3] < 0 or v[2] > 0 or v[0] == first[0] + bevel or min(abs(v[0] - h0), abs(v[0] - h1)) > .04]
        for h in (h0, h1):
            rows.insert(next(i for i, v in enumerate(rows) if v[3] == 0 and v[0] > h), (h, 0, 0, 0))
    pts = []
    for y, z, turn, h in rows:
        for x, g in ways:
            e = FACE + min(g, h)
            pts.append((x, y - math.sin(turn) * e, z + math.cos(turn) * e))
    n, faces, tone = len(ways), [], []
    for j, (r0, r1) in enumerate(zip(rows, rows[1:])):
        for i, (w0, w1) in enumerate(zip(ways, ways[1:])):
            if hole and x0 < (w0[0] + w1[0]) / 2 < x1 and h0 < (r0[0] + r1[0]) / 2 < h1:
                continue
            faces.append((j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i))
            tone.append(COAL if min(w0[1], w1[1], r0[3], r1[3]) < -bevel - 1e-6 else col)
    k.new()
    with k.along('y'):
        k.mesh(pts, faces, 'panel', tone)


def toe(k, a, b, glow=0.0):
    """The wall ends above the floor; its foot lies back in the shadow. It can carry a line of light."""
    k.section([(0, -.05), (0, .010), (.006, -.006), (.020, -.020), (.045, -.027), (TOE + .010, -.028), (TOE + .010, -.05)], a, b, 'dark', COAL, caps=False)
    if glow:
        with k.lit('Hall.lamps'), facing_down(k, TOE - .0015):
            k.sheet(rect(a + .03, -.017, b - .03, -.005), 0, 'lamp', tuple(c * .32 for c in SOFT_WHITE))
            k.lamp(((a + b) / 2, -.011, .003), (0, .75, 1), SOFT_WHITE, 1.5 * glow * (b - a), b - a - .08, .010, 150)


def rail(k, a, b):
    """The bar one's hand follows. It lies in the gap between the two panels, flush with them."""
    y = (LOW + GROOVE) / 2
    k.sheet(rect(a - .01, LOW - .012, b + .01, GROOVE + .012), -.050, 'dark', COAL)
    sec = [(y + .0165 * math.sin(t), -.0045 + .0130 * math.cos(t)) for t in np.linspace(0, 2 * math.pi, 19)[:-1]]
    with k.along('x'):
        k.section(sec, a - .004, b + .004, 'plastic', (.120, .114, .104), caps=False)
    for x in np.linspace(a, b, max(1, round((b - a) / 1.1)) * 2 + 1)[1::2]:
        k.slab((x - .030, y - .0085, -.052), (x + .030, y + .0085, -.008), 'dark', GRAPHITE, .003)


def lower(k, a, b, glow=0.0, cuts=()):
    """Everything up to the rail: foot and rail in one length, the panel between them in as many as `cuts` makes of it."""
    toe(k, a - .02, b + .02, glow)
    ends = [a, *cuts, b]
    for i, (p, q) in enumerate(zip(ends, ends[1:])):
        smooth(k, p + EDGE * (i > 0), TOE, q - EDGE * (i < len(cuts)), LOW, FACE, STONE)
    rail(k, a, b)


def hatch(k, x0, y0, x1, y1, z, code, col=BONE):
    """A way to what runs behind the wall: a joint, a flush latch, a number."""
    o = rounded(x0, y0, x1, y1, .016, 5)
    k.sheet(offset(o, -.0030), z + .0004, 'dark', INK)
    with k.along('y'):
        k.plate(o, z + .0026, .0024, 'panel', col, .0016)
    well = rounded(x1 - .050, (y0 + y1) / 2 - .045, x1 - .030, (y0 + y1) / 2 + .045, .008, 4)
    k.sheet(well, z + .0026 + ON, 'dark', INK); k.sheet(offset(well, .0035), z + .0026 + 2 * ON, 'dark', IRON_)
    k.text(code, .017, 'print', (.14, .142, .142), font='light', x=x0 + .030, y=y0 + .030, z=z + .0026 + ON)


# ---------------------------------------------------------------- lamps

def lens(k, x0, y0, x1, y1, z, depth, colour, gain, power, aim=(0, 0, 1), blades=0, frame=.016, spread=150, col=IRON_, splay=.010):
    """A lamp in the surface one draws on: a rim, a splayed tray, the diffuser at its bottom, blades across it."""
    mouth, floor_ = rounded(x0, y0, x1, y1, .008, 4), rounded(x0 + splay, y0 + splay, x1 - splay, y1 - splay, .005, 4)
    k.plate(rounded(x0 - frame, y0 - frame, x1 + frame, y1 + frame, .014, 4), z + .005, .006, 'dark', col, .0032, [mouth])
    k.band(mouth, floor_, z + .002, z - depth, 'alloy', ALLOY)
    with k.lit('Hall.lamps'):
        k.sheet(floor_, z - depth, 'lamp', tuple(c * gain for c in colour))
        if power:
            k.lamp(((x0 + x1) / 2, (y0 + y1) / 2, z + .0015), aim, colour, power, x1 - x0 - .02, y1 - y0 - 2 * splay, spread)
    if blades:
        for x in np.linspace(x0, x1, blades + 2)[1:-1]:
            k.slab((x - .0011, y0 + .002, z - depth * .62), (x + .0011, y1 - .002, z - .003), 'alloy', ALLOY, .0008, 1)


def gutter(k, x0, w0, x1, w1, z, col):
    """A strip of floor between a wall and a metal edge. It has rows of its own inside: its borders lie in the dark of both."""
    k.new()
    ws = [w0, w0 + .030, (w0 + w1) / 2, w1 - .022, w1]
    xs = [x0, x0 + .030, *np.linspace(x0, x1, max(3, round((x1 - x0) / .22)) + 1)[1:-1], x1 - .030, x1]
    n = len(xs)
    k.mesh([(x, w, z) for w in ws for x in xs], [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(len(ws) - 1) for i in range(n - 1)], 'floor', col)


# ---------------------------------------------------------------- doors, signs

def leaf(k, x0, x1, y0, y1, z, lead, col=BONE, number=None, edge=.0040):
    """Face of a sliding door, looking along +Z at z: one tall field let into it, a grip in the
    edge that shuts, a plate where feet go. Nothing stands out: it has to slide into the wall."""
    s = 1 if lead > (x0 + x1) / 2 else -1
    inner = lead - s * .150                                  # beside the grip the sheet stays whole
    far = (x0 if s > 0 else x1) + s * .060
    fx0, fx1 = sorted((inner, far))
    px = lead - s * .076
    grip = rounded(px - .025, .88, px + .025, 1.26, .018, 6)
    fy0, fy1, e = .255, y1 - .075, .0018
    lip = rounded(fx0, fy0, fx1, fy1, .022, 6)
    with k.whole(), k.along('y'):
        # laid out in pieces: cut from one sheet the triangles get long, and light lies on them in wedges
        whole = rect(x0, y0, x1, y1)
        k.band(whole, offset(whole, e), z - e, z, 'panel', col)
        gx0, gx1 = sorted((lead - s * e, inner))
        hx0, hx1 = sorted((far, (x0 if s > 0 else x1) + s * e))
        for p in (rect(x0 + e, y0 + e, x1 - e, fy0), rect(x0 + e, fy1, x1 - e, y1 - e), rect(hx0, fy0, hx1, fy1), rect(gx0, fy0, gx1, .84), rect(gx0, 1.30, gx1, fy1)):
            k.sheet(p, z, 'panel', col)
        k.sheet(rect(gx0, .84, gx1, 1.30), z, 'panel', col, [grip])
        n = len(lip) // 4
        for i, c in enumerate(((fx0, fy0), (fx1, fy0), (fx1, fy1), (fx0, fy1))):
            k.sheet([c, *reversed(lip[i * n:(i + 1) * n])], z, 'panel', col)
        k.band(lip, offset(lip, e), z, z - e, 'panel', col)
        dished(k, offset(lip, e), z, .010, 'panel', col, .012, lip=e)
    # the grip: a dark well with a bar across it one can get one's fingers behind
    k.band(grip, grip, z - .001, z - .0155, 'dark', IRON_); k.sheet(grip, z - .0155, 'dark', INK)
    k.sheet(offset(grip, -.004), z + ON, 'dark', GUN, [grip]); k.band(offset(grip, -.004), offset(grip, -.004), z - .001, z + ON, 'dark', GUN)
    k.slab((px - .0095, .905, z - .0095), (px + .0095, 1.235, z + .0002), 'dark', (.190, .186, .176), .0045, 3)
    k.plate(rounded(x0 + .012, y0 + .010, x1 - .012, .190, .006, 4), z + .0014, .0014, 'dark', SLATE, .0006)
    if number:
        k.text(number, .135, 'print', (.060, .064, .068), font='light', x=fx0 + .045, y=y1 - .075 - .175, z=z - .0100 + ON)


def sign(k, x0, y0, x1, y1, z, name, gain=.9, depth=.030, glow=0.0, colour=COOL_WHITE):
    """A lit sign: a shallow case with a glass front."""
    k.plate(rounded(x0 - .012, y0 - .012, x1 + .012, y1 + .012, .012, 5), z, depth, 'dark', IRON_, .004)
    k.plate(rounded(x0 - .004, y0 - .004, x1 + .004, y1 + .004, .006, 4), z + .0012, .0014, 'gloss', INK, .0006)
    k.picture(x0, y0, x1, y1, z + .0012 + ON, page(name), gain=gain)
    if glow:
        with k.lit('Hall.lamps'):
            k.lamp(((x0 + x1) / 2, (y0 + y1) / 2, z + .012), (0, 0, 1), colour, glow, x1 - x0, y1 - y0, 170)


def sheet_on(k, x, y, z, w, h, name, turn=0.0, curl=.010, tape=True):
    """A sheet of paper somebody has stuck to a wall; its foot has begun to roll up."""
    u0, v0, u1, v1 = page(name)
    n, m = 8, 10
    with k.at(x, y, z, rz=turn):
        pts = [((i / n - .5) * w, (j / m - .5) * h, .0006 + curl * max(0, 1 - j / m * 2.6) ** 2 + .0012 * math.sin(i * .9) * (1 - j / m)) for j in range(m + 1) for i in range(n + 1)]
        uv = [(u0 + (u1 - u0) * i / n, v1 + (v0 - v1) * j / m) for j in range(m + 1) for i in range(n + 1)]
        faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(m) for i in range(n)]
        k.solid('paper', pts, faces, 'photo', (.6, .6, .6), [uv[i] for f in faces for i in f])
        if tape:
            for s in (-1, 1):
                with k.at(s * (w / 2 - .010), h / 2 - .004, .0016, rz=s * -.5):
                    k.sheet(rect(-.018, -.006, .018, .006), 0, 'plastic', (.50, .47, .38))
