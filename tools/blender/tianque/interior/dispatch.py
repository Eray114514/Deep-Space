"""The dispatch desk right of the gate, and the recess it stands in.

One folded worktop runs the length of the recess. The left run is the berth
desk where the player reads the ship's file, the right run steps back to make
room for a seated operator. The section is the same all the way, so it is drawn
once as distances from the front edge and carried round the two corners.
"""
import json
from contextlib import contextmanager

from forge import *

# ---- plan of the front edge (u, w)
LEFT, RIGHT = 7.46, 15.70
EDGE = 3.72                      # front edge of the left run
STEP = .62                       # the right run lies this much further back
TURN = 11.60, 12.42              # the edge turns back between these two u

# ---- section: d is the way from the front edge towards the wall
TOP = .930                       # height of the front edge
LIP = .014                       # width of its machined trim
FOLD = .54, .958                 # the crease between worktop and bank
BANK = .88, 1.110                # upper edge of the bank
LEDGE = .84, 1.10                # shelf that carries the displays
LEDGE_Y = 1.136
SOFFIT = .47, .660               # underside of the desk meets the base
FOOT = .64, .085                 # foot of the base
TOE = .70

# ---- displays: centre u, y, w, width, height, turn towards the player
BERTH = 9.17, 1.99, 2.80, 1.386, .770, 0
TRAFFIC = 13.45, 1.80, 2.20, 1.150, .648, 17
STRIP = 7.82, 10.72, .1525       # touch strip in the bank: u0, u1, height
LIFTS = 14.42, .420, .298        # inset display in the right bank: centre u, size
CLOCK = 12.33, 13.23, 1.835, .169  # on the wall rail: u0, u1, foot, height

# ---- what a hand reaches, by centre u
KEYS = (0, 9.17), (2, 13.66)     # keyboards: run, u
INTERCOM = 12.98                 # in the right bank
MICROPHONE = 10.12               # in the slot of the ledge
SLATE_AT = 10.40, .275, 11       # u, way up the worktop, degrees it lies turned
CUP = 10.80, .335                # u, way up the worktop
CUP_WELL = .0475
LEVER = 11.16
CHAIR = 13.66, 3.40, 14          # u, w, degrees it was left turned

# ---- walls of the recess
FACE = BAY_BACK + .055           # face of the panels on the rear wall
SKIRT = .12
DADO = 1.02
RAIL = 1.74, 1.80
HEAD = 2.62
VENT = 2.66, 2.86
CEILING = 3.03
POST = .014                      # dark fillet in the two rear corners
COVE = .86                       # the ceiling stops here; the wall wash is behind
JOINTS = 9.55, 12.15, 14.90      # upright joints of the rear wall
RACK = 12.33, 1.105, 3, 11       # equipment bay: left edge, foot, racks side by side, height in units

ATLAS = json.loads((HERE / 'screens.json').read_text())


def slot_of(name):
    x, y, w, h = ATLAS['slots'][name]
    W, H = ATLAS['size']
    return (x + .5) / W, (y + .5) / H, (x + w - .5) / W, (y + h - .5) / H


# ---- the folded run

def front(d):
    """The front edge moved d towards the wall: four plan points (u, w)."""
    pts = [np.array(p, float) for p in ((LEFT, EDGE), (TURN[0], EDGE), (TURN[1], EDGE - STEP), (RIGHT, EDGE - STEP))]
    way = [(b - a) / np.linalg.norm(b - a) for a, b in zip(pts, pts[1:])]
    side = [np.array([e[1], -e[0]]) for e in way]
    out = [pts[0] + side[0] * d]
    for i in (1, 2):
        a, b = side[i - 1], side[i]
        out.append(pts[i] + (a + b) / (1 + a @ b) * d)
    return out + [pts[3] + side[2] * d]


@contextmanager
def strip(k, run, a, b):
    """The face of one run between two rows (d, y) of the section. Local X
    follows the edge, local Y climbs from a to b, Z looks out. On the two
    straight runs local X equals u. Yields the outline of the face."""
    lo, hi = front(a[0]), front(b[0])
    p = [np.array([q[0], y, q[1]]) for q, y in ((lo[run], a[1]), (lo[run + 1], a[1]), (hi[run + 1], b[1]), (hi[run], b[1]))]
    x = (p[1] - p[0]) / np.linalg.norm(p[1] - p[0])
    n = np.array([x[2], 0, -x[0]])
    up = n * (b[0] - a[0]) + np.array([0, b[1] - a[1], 0])
    up /= np.linalg.norm(up)
    o = p[0] if run == 1 else np.array([0, a[1], p[0][2]])
    with k.frame(o, x, up):
        yield [(float((q - o) @ x), float((q - o) @ up)) for q in p]


def along(k, rows, fin, col):
    """Sweep rows (d, y) along the whole desk without joints."""
    for (a, b) in zip(rows, rows[1:]):
        lo, hi = front(a[0]), front(b[0])
        pts = [(q[0], a[1], q[1]) for q in lo] + [(q[0], b[1], q[1]) for q in hi]
        k.mesh(pts, [(i, i + 1, 5 + i, 4 + i) for i in range(3)], fin, col)


def split(outline, us):
    """Cut a four sided run face into cells at the given u."""
    (a, y0), (b, _), (c, y1), (d, _) = outline
    lo, hi = [a, *us, b], [d, *us, c]
    return [[(lo[i], y0), (lo[i + 1], y0), (hi[i + 1], y1), (hi[i], y1)] for i in range(len(us) + 1)]


def desk(k):
    """The folded desk from cheek to cheek."""
    worktop(k)
    bank(k)
    ledge(k)
    # machined front edge, 26 mm thin, and the splayed underside
    along(k, [(LIP, TOP - .026), (.003, TOP - .026), (0, TOP - .023), (0, TOP - .003), (.003, TOP), (LIP - .002, TOP)], 'alloy', ALLOY)
    along(k, [(LIP - .002, TOP), (LIP - .002, TOP - .01)], 'graphite', INK)
    along(k, [SOFFIT, (.060, TOP - .046), (LIP, TOP - .026)], 'graphite', GRAPHITE)
    base(k)
    cheek(k, LEFT, 0, True)
    cheek(k, RIGHT, STEP, False)


def worktop(k):
    """The writing surface and what is let into it."""
    joints = {0: [10.02], 1: [], 2: [14.30]}
    for run in range(3):
        with strip(k, run, (LIP, TOP), FOLD) as face:
            wells = [deck_outline(u) for r, u in KEYS if r == run]
            if run == 0:
                wells += [lever_outline(), circle(*CUP, CUP_WELL, 40)]
            for cell in split(face, joints[run]):
                holes = [w for w in wells if cell[0][0] < w[0][0] < cell[1][0]]
                k.plate(offset(cell, .002), 0, .012, 'shell', GRAPHITE, .0015, holes, edge=('graphite', INK))
            k.sheet(face, -.012, 'graphite', INK)
            for r, u in KEYS:
                if r == run:
                    keydeck(k, u)
            if run == 0:
                gate_lever(k)
                k.sheet(circle(*CUP, CUP_WELL, 40), -.006, 'seal', RUBBER)
                cup(k, *CUP)
                slate(k, *SLATE_AT)


def bank(k):
    """The steep black band behind the worktop with everything that is touched."""
    for run in range(3):
        with strip(k, run, FOLD, BANK) as face:
            y = .5 * face[2][1] - .012
            holes = []
            if run == 0:
                u0, u1, h = STRIP
                m = (u0 + u1) / 2
                holes = inset(k, u0, y - h / 2, u1, y + h / 2, .009, [(u0, m, 'keysA'), (m, u1, 'keysB')])
            elif run == 2:
                u, w, h = LIFTS
                holes = inset(k, u - w / 2, y - h / 2, u + w / 2, y + h / 2, .009, [(u - w / 2, u + w / 2, 'lifts')])
                intercom(k, INTERCOM, y)
            k.plate(offset(face, .002), 0, .012, 'shell', INK, .0015, holes, edge=('graphite', INK))
            k.sheet(face, -.013, 'graphite', INK, holes)
    # closes the crease from below
    along(k, [(FOLD[0] - .015, FOLD[1] - .015), (FOLD[0] + .020, FOLD[1] - .005)], 'graphite', INK)


def glass(k, outline, z, pictures, gain=1.0):
    """Black glass at z with live pictures (x0, y0, x1, y1, page) in it, side
    by side. The pictures fill an opening, so nothing lies on top of them."""
    k.band(outline, outline, z - .004, z - .0008, 'gloss', INK)
    k.band(outline, offset(outline, .0008), z - .0008, z, 'gloss', INK)
    k.sheet(offset(outline, .0008), z, 'gloss', INK, [rect(*pictures[0][:2], *pictures[-1][2:4])])
    for x0, y0, x1, y1, page in pictures:
        k.screen(x0, y0, x1, y1, z, slot_of(page), gain)


def inset(k, x0, y0, x1, y1, m, pages):
    """Display let into a panel, flush. Returns the opening it needs."""
    hole = rounded(x0 - m - .002, y0 - m - .002, x1 + m + .002, y1 + m + .002, .006, 3)
    k.sheet(hole, -.012, 'graphite', INK)
    glass(k, offset(hole, .002), -.0006, [(a, y0, b, y1, page) for a, b, page in pages], .8)
    return [hole]


# ---- instruments in the worktop

KEYDECK = .538, .182, .222       # width, height, distance from the front joint
PITCH = .019
ROWS = [                         # labels, widths in keys
    ("' 1 2 3 4 5 6 7 8 9 0 - =", [1] * 13 + [2]),
    ('Q W E R T Y U I O P [ ]', [1.5] + [1] * 12 + [1.5]),
    ("A S D F G H J K L ; '", [1.75] + [1] * 11 + [2.25]),
    ('Z X C V B N M , . /', [2.25] + [1] * 10 + [2.75]),
    ('', [1.25] * 3 + [6.25] + [1.25] * 4),
]


def deck_outline(u):
    w, h, y = KEYDECK
    return rounded(u - w / 2, y, u + w / 2, y + h, .006, 3)


def keycap(k, x0, y0, x1, y1, z, col, label='', size=.0066):
    """Flat cap 4 mm tall over its well."""
    g = .0011
    o = [rect(x0 + g + d, y0 + g + d, x1 - g - d, y1 - g - d) for d in (0, .0006, .0014)]
    k.band(o[0], o[1], z, z + .0034, 'shell', col)
    k.band(o[1], o[2], z + .0034, z + .0042, 'shell', col)
    k.sheet(o[2], z + .0042, 'shell', col)
    if label:
        k.text(label, size, 'print', WHITE, align='c', x=(x0 + x1) / 2, y=(y0 + y1) / 2 - size * .34, z=z + .0042, lift=.0002)


def keydeck(k, u):
    """Keyboard, number pad and trackball in one machined deck, let into the
    worktop and 2 mm proud of it."""
    w, h, y = KEYDECK
    outline = offset(deck_outline(u), .002)
    x, z = u - w / 2 + .022, .002
    f0 = y + .022                                  # foot of the key fields
    field, pad = rect(x, f0, x + 15 * PITCH, f0 + 5 * PITCH), rect(x + 15.8 * PITCH, f0, x + 19.8 * PITCH, f0 + 5 * PITCH)
    strip0 = rect(x, f0 + 5.45 * PITCH, x + 19.8 * PITCH, f0 + 6.45 * PITCH)
    cx, cy, r = u + w / 2 - .064, f0 + 3.2 * PITCH, .0290
    ball = circle(cx, cy, r, 40)
    wells = [offset(o, -.0012) for o in (field, pad, strip0)]
    k.plate(outline, z, .008, 'alloy', DARK_ALLOY, .001, wells + [ball])
    k.plate(rounded(x, y - .078, x + 19.8 * PITCH, y - .014, .008, 4), .0045, .0045, 'soft', CLOTH, .002)   # wrist rest
    zk = z - .0022
    for o in wells:
        k.sheet(o, zk, 'graphite', INK)
    for j, (labels, widths) in enumerate(ROWS):
        a, yy, labels = x, f0 + (4 - j) * PITCH, labels.split()
        for i, n in enumerate(widths):
            q = i - (j > 0)                        # these rows open with a wide or blank key
            label = labels[q] if n == 1 and 0 <= q < len(labels) else ''
            keycap(k, a, yy, a + n * PITCH, yy + PITCH, zk, SLATE if n == 1 or n > 6 else GRAPHITE, label)
            a += n * PITCH
    a = pad[0][0]
    for i, label in enumerate('. 0 - 1 2 3 4 5 6 7 8 9'.split()):
        keycap(k, a + i % 3 * PITCH, f0 + i // 3 * PITCH, a + (i % 3 + 1) * PITCH, f0 + (i // 3 + 1) * PITCH, zk, SLATE, label)
    for i in range(3):
        keycap(k, a + i * PITCH, f0 + 4 * PITCH, a + (i + 1) * PITCH, f0 + 5 * PITCH, zk, GRAPHITE)
    for lo, hi, label in ((0, 2, 'SEND'), (2, 4, 'TALK'), (4, 5, '')):
        keycap(k, a + 3 * PITCH, f0 + lo * PITCH, a + 4 * PITCH, f0 + hi * PITCH, zk, PANEL if label else GRAPHITE)
        k.text(label, .0056, 'print', INK, align='c', x=a + 3.5 * PITCH, y=f0 + (lo + 1) * PITCH - .002, z=zk + .0042, lift=.0002)
    # function row in blocks of four
    a = x
    for i in range(18):
        keycap(k, a, strip0[0][1], a + PITCH, strip0[2][1], zk, GRAPHITE, 'F%d' % i if 0 < i < 17 else 'ESC' if not i else '', .0048)
        a += PITCH + (.36 * PITCH if i % 4 == 0 or i == 17 else 0)
    # trackball in a steel seat, a key either side
    k.lathe((cx, cy, z), (0, 0, 1), [(r + .0045, -.001), (r + .0040, .0012), (r + .0008, .0016), (r - .0016, -.0005), (r - .002, -.006)], 'steel', ALLOY, n=40)
    k.sphere((cx, cy, z - .0105), .0265, 'gloss', INK, n=32, m=16)
    for s in (-1, 1):
        b = rect(cx + s * .020 - .0175, f0 + .001, cx + s * .020 + .0175, f0 + .017)
        keycap(k, *b[0], *b[2], z, SLATE)


def lever_outline():
    return rounded(LEVER - .052, .150, LEVER + .052, .430, .006, 3)


def gate_lever(k):
    """Manual release of the outer gate: a blade in a slot between two fins,
    three positions."""
    o, x, z = lever_outline(), LEVER, .002
    slot0, slot1 = .205, .345
    slit = rect(x - .0055, slot0, x + .0055, slot1)
    k.plate(offset(o, .002), z, .010, 'alloy', DARK_ALLOY, .001, [slit])
    k.sheet(slit, z - .010, 'void', INK)
    for s in (-1, 1):
        k.prism_x([(slot0 - .012, z), (slot0 + .004, z + .016), (slot1 - .004, z + .016), (slot1 + .012, z)], x + s * .022 - .002, x + s * .022 + .002,
                  'alloy', ALLOY, caps=True)
    for q, name in ((0, 'SEAL'), (.5, 'HOLD'), (1, 'OPEN')):
        y = slot0 + .012 + (slot1 - slot0 - .024) * q
        k.sheet(rect(x + .027, y - .0006, x + .034, y + .0006), z + .0004, 'print', WHITE)
        k.text(name, .0080, 'print', WHITE, align='r', x=x - .027, y=y - .0028, z=z, lift=.0004)
    k.text('OUTER GATE', .0118, 'print', WHITE, align='c', x=x, y=.392, z=z, lift=.0004, spacing=1.05)
    k.text('MANUAL', .0085, 'print', GREY, align='c', x=x, y=.376, z=z, lift=.0004, spacing=1.05)
    # the lever itself, resting at SEAL
    with k.at(x, slot0 + .014, z - .004, rx=math.radians(14)):
        k.cbox((-.0040, -.0085, 0), (.0040, .0085, .058), 'steel', STEEL, .001)
        k.cbox((-.0255, -.0075, .056), (.0255, .0075, .069), 'shell', OCHRE, .0016)


def intercom(k, u, y):
    """Speaker, four call keys and a handset for the yard line."""
    w, h, z = .290, .230, .003
    x0, y0 = u - w / 2, y - h / 2
    slots = [rect(x0 + .100, y0 + .110 + i * .017, x0 + w - .024, y0 + .117 + i * .017) for i in range(6)]
    k.plate(rounded(x0, y0, x0 + w, y0 + h, .006, 3), z, z, 'alloy', DARK_ALLOY, .001, slots)
    k.sheet(rect(x0 + .09, y0 + .10, x0 + w - .01, y0 + h - .01), .0008, 'void', INK)
    for i, label in enumerate(('01', '02', '03', '04')):
        a = x0 + .100 + i * .0425
        keycap(k, a, y0 + .055, a + .036, y0 + .083, z, SLATE, label, .010)
    k.text('YARD LINE', .013, 'print', WHITE, x=x0 + .100, y=y0 + .026, z=z, lift=.0004, spacing=1.06)
    cx, foot = x0 + .048, y0 + .012
    for lo, hi, half, deep in ((.000, .050, .023, .034), (.046, .162, .016, .027), (.158, .208, .023, .034)):
        k.cbox((cx - half, foot + lo, z + .008), (cx + half, foot + hi, z + deep), 'seal', RUBBER, .005)
    for a in (.012, .172):
        k.box((cx - .015, foot + a, z), (cx + .015, foot + a + .022, z + .010), 'graphite', INK)
    k.tube([(cx, foot + .004, z + .018), (cx, foot - .024, z + .016), (cx + .034, foot - .028, z + .008), (cx + .034, foot + .012, z)],
           .0032, 'seal', RUBBER, n=8, bend=.014)


def cup(k, x, y):
    """Insulated tumbler standing in its well."""
    base = (x, y, -.006)
    k.lathe(base, (0, 0, 1), [(0, 0), (.0330, 0), (.0345, .0015), (.0345, .010)], 'steel', STEEL, n=36)
    k.lathe(base, (0, 0, 1), [(.0345, .010), (.0352, .0108), (.0385, .118), (.0385, .124), (.0378, .1246)], 'shell', PALE, n=36)
    k.lathe(base, (0, 0, 1), [(.0378, .1246), (.0376, .131)], 'steel', STEEL, n=36)
    k.lathe(base, (0, 0, 1), [(.0386, .131), (.0390, .132), (.0390, .141), (.0376, .1435), (.0345, .1435), (.0335, .1400), (0, .1400)], 'seal', RUBBER, n=36)
    k.cbox((x - .010, y + .012, .1335), (x + .010, y + .027, .1395), 'seal', INK, .002)


def slate(k, x, y, turn):
    """The turnaround sheet on a slate, left where it was signed."""
    w, h, m = .105, .1425, .009
    with k.at(x, y, 0, rz=math.radians(turn)):
        o = rounded(-w - m, -h - m, w + m, h + m, .009, 4)
        k.plate(offset(o, -.0015), .0062, .0062, 'alloy', ALLOY, .0012, [o])
        glass(k, o, .0066, [(-w, -h, w, h, 'sheet')], .55)
        # pen in its clip along the edge
        k.cyl((w + m + .0065, -.070, .0042), (w + m + .0065, .066, .0042), .0038, 'graphite', GRAPHITE, n=14)
        k.cyl((w + m + .0065, -.082, .0042), (w + m + .0065, -.070, .0042), .0012, 'steel', STEEL, n=14, r1=.0038)


def ledge(k):
    """Shelf with a T slot that takes the feet of the display posts. A light
    under its nose washes the bank and the worktop."""
    a, b = LEDGE
    y, t = LEDGE_Y, .022
    s0, s1 = 1.000, 1.030
    along(k, [(a + .016, y - t), (a + .003, y - t), (a, y - t + .003), (a, y - .003), (a + .003, y), (s0 - .012, y)], 'alloy', DARK_ALLOY)
    along(k, [(s0 - .012, y), (s0 - .012, y + .002), (s0, y + .002), (s0, y - .012)], 'alloy', ALLOY)
    along(k, [(s0, y - .012), (s1, y - .012)], 'void', INK)
    along(k, [(s1, y - .012), (s1, y + .002), (s1 + .012, y + .002), (s1 + .012, y)], 'alloy', ALLOY)
    along(k, [(s1 + .012, y), (b - .003, y), (b, y - .003), (b, .02)], 'alloy', DARK_ALLOY)
    along(k, [(BANK[0] + .03, y - t), (a + .030, y - t)], 'graphite', INK)
    along(k, [(BANK[0], BANK[1] - .006), (BANK[0], y - t)], 'graphite', INK)
    along(k, [(a + .030, y - t), (a + .016, y - t)], 'lamp', tuple(c * .22 for c in DAY))
    for run, watts in ((0, 6), (2, 4.5)):
        lo, hi = front(a + .02)[run], front(a + .02)[run + 1]
        k.light('area', ((lo[0] + hi[0]) / 2, y - t - .004, lo[1]), (0, -1, .35), DAY, watts, size=hi[0] - lo[0], size_y=.014, spread=math.radians(170))


def base(k):
    """Graphite base, set back for knees and feet."""
    joints = {0: [8.84, 10.22], 1: [], 2: [13.50, 14.60]}
    for run in range(3):
        with strip(k, run, FOOT, SOFFIT) as face:
            for i, cell in enumerate(split(face, joints[run])):
                holes = []
                if (run, i) in ((0, 1), (2, 1)):
                    x0, x1, y1 = cell[0][0] + .16, cell[1][0] - .16, cell[2][1]
                    holes = [rounded(x0, y1 - .20, x1, y1 - .08, .008, 3)]
                    k.louvre(x0, y1 - .20, x1, y1 - .08, -.004, pitch=.020, depth=.022, blade=.0025)
                k.plate(offset(cell, .004), 0, .02, 'graphite', GRAPHITE, .003, holes, edge=('graphite', INK))
            k.sheet(face, -.021, 'graphite', INK)
    along(k, [(TOE, 0), (TOE, FOOT[1])], 'graphite', INK)
    along(k, [(TOE, FOOT[1]), FOOT], 'graphite', INK)
    # seen from above through the joint at the foot of the panels
    along(k, [(FOOT[0], FOOT[1] + .001), (FOOT[0] + .030, FOOT[1] + .001)], 'graphite', INK)
    for run in (0, 2):
        lo, hi = front(.05)[run], front(.05)[run + 1]
        k.light('area', ((lo[0] + hi[0]) / 2, TOP - .06, lo[1]), (0, -1, -.4), DAY, 9, size=hi[0] - lo[0] - .2, size_y=.02, spread=math.radians(165))


def cheek(k, u, back, left):
    """End panel: the section of the desk cut from one 32 mm plate, 8 mm proud
    of everything it closes."""
    g, t = .008, .032
    rows = [(LEDGE[1] + g, 0), (FOOT[0] - .02, 0), (SOFFIT[0] - g, SOFFIT[1] - g), (.02, TOP - .040), (-g, TOP - .030), (-g, TOP + g),
            (FOLD[0] - g * .4, FOLD[1] + g), (LEDGE[0] - g, LEDGE_Y + g), (LEDGE[1] + g, LEDGE_Y + g)]
    line = [(EDGE - back - d, y) for d, y in rows]
    s = -1 if left else 1
    outer, inner = u + s * t, u
    for at, flip in ((outer, left), (inner, not left)):
        with k.frame((at, 0, 0), (0, 0, 1 if flip else -1), (0, 1, 0)):
            o = line if flip else flipped(line)
            if at == outer:
                k.plate(o, 0, t, 'shell', SLATE, .003)
                if left:
                    k.text('A01', .070, 'print', GREY, x=line[0][0] + .06, y=.985, z=0, spacing=1.06)
                    door = rounded(line[0][0] + .06, .16, line[0][0] + .36, .62, .010, 4)
                    k.sheet(offset(door, -.003), .0004, 'void', INK)
                    k.plate(door, .0015, .001, 'shell', SLATE, .001)
                    for x in (door[0][0] + .012, line[0][0] + .33):
                        for y in (.19, .59):
                            k.screw(x, y, .0015, .006)
            else:
                k.sheet(o, 0, 'shell', SLATE)


# ---- displays

def display(k, spot, name, post):
    """Flat display: black glass in a 3 mm alloy edge, a shallow electronics
    shell behind, held by a blade that stands in the T slot of the ledge."""
    u, y, w, W, H, turn = spot
    a = math.radians(turn)
    with k.frame((u, y, w), (math.cos(a), 0, math.sin(a)), (0, 1, 0)):
        m, low = .011, .026
        edge = rounded(-W / 2 - m, -H / 2 - low, W / 2 + m, H / 2 + m, .006, 3)
        k.plate(offset(edge, -.003), -.0008, .0135, 'alloy', ALLOY, .0015, [edge])
        glass(k, edge, 0, [(-W / 2, -H / 2, W / 2, H / 2, name)])
        k.box((-W / 2 - m, -H / 2 - low, -.0146), (W / 2 + m, H / 2 + m, -.0145), 'graphite', GRAPHITE, only=['-z'])
        k.cbox((-W * .36, -H * .30, -.046), (W * .36, H * .34, -.014), 'graphite', GRAPHITE, .010)
        k.box((-.09, -.07, -.062), (.09, .07, -.046), 'alloy', DARK_ALLOY)
    mast(k, u, post, y, w)


def mast(k, u, w, top, screen):
    """Telescoping mast: a foot clamped in the T slot of the ledge, a sleeve,
    the inner post with its height scale and the cables of the display."""
    y0 = LEDGE_Y + .002
    y1, y2 = y0 + .016, y0 + .175
    k.cbox((u - .105, y0, w - .032), (u + .105, y1, w + .032), 'alloy', DARK_ALLOY, .002)
    with k.lying(y=y1):
        for s in (-1, 1):
            k.screw(u + s * .086, -w, 0, .0065)
    k.cbox((u - .054, y1, w - .018), (u + .054, y2, w + .018), 'graphite', GRAPHITE, .003)
    k.cbox((u - .056, y2 - .002, w - .020), (u + .056, y2 + .008, w + .020), 'alloy', ALLOY, .0015)
    y2 += .008
    f = w + .012
    for s in (-1, 1):
        k.cbox((u + s * .015, y2, w - .012), (u + s * .042, top + .05, f), 'alloy', DARK_ALLOY, .0015)
    k.box((u - .017, y2, w - .012), (u + .017, top + .05, w - .006), 'graphite', INK, only=['+z', '-z'])
    for s in (-1, 1):
        k.cyl((u + s * .0068, y2, w + .001), (u + s * .0068, top - .03, w + .001), .0058, 'seal', RUBBER, n=10, caps=(False, False))
    n = int((top - .42 - y2) / .010)
    for i in range(1, n):
        y = y2 + i * .010
        k.sheet(rect(u - .0395, y - .0006, u - (.0290 if i % 5 == 0 else .0340), y + .0006), f + .0004, 'print', GREY)
    # tilt head
    k.cbox((u - .060, top - .040, f - .004), (u + .060, top + .040, screen - .058), 'graphite', GRAPHITE, .003)


def microphone(k):
    """Goose neck in the T slot of the ledge."""
    u, w, y = MICROPHONE, EDGE - 1.015, LEDGE_Y + .002
    k.cbox((u - .026, y, w - .030), (u + .026, y + .012, w + .030), 'alloy', DARK_ALLOY, .002)
    k.cyl((u, y + .012, w), (u, y + .040, w), .0085, 'graphite', GRAPHITE, n=18)
    neck = [(u, y + .040, w), (u, y + .185, w + .010), (u - .012, y + .270, w + .110), (u - .030, y + .262, w + .200)]
    k.tube(neck, .0042, 'seal', RUBBER, n=12, bend=.11, steps=9)
    a, b = np.array(neck[-1]), np.array(neck[-1]) - np.array(neck[-2])
    b /= np.linalg.norm(b)
    k.cyl(a, a + b * .014, .0065, 'steel', ALLOY, n=20)
    k.lathe(a + b * .014, b, [(.0065, 0), (.0115, .003), (.0115, .050), (.0100, .056), (0, .058)], 'grille', GRAPHITE, n=24)


# ---- operator's seat

# the back in profile, above the pan: y, z, half width
BACK_LINE = [(.115, .234, .206), (.200, .224, .224), (.285, .236, .228), (.390, .258, .226), (.480, .281, .216), (.575, .312, .202)]

def curved(k, rows, bow, t, fin, col, n=8):
    """Padded shell. rows are (y, z, half width) from the foot up; it wraps
    forward (towards -Z) by `bow` at its edges and is t thick."""
    s = np.linspace(-1, 1, n + 1)
    m = len(rows)
    near, far = [], []
    for y, z, w in rows:
        near += [(a * w, y, z - bow * a * a - t) for a in s]
        far += [(a * w, y, z - bow * a * a) for a in s]
    at = lambda i, j: i * (n + 1) + j
    grid = [(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)) for i in range(m - 1) for j in range(n)]
    o = len(near)
    rim = [at(0, j) for j in range(n + 1)] + [at(i, n) for i in range(1, m)] + [at(m - 1, j) for j in range(n - 1, -1, -1)] + [at(i, 0) for i in range(m - 2, 0, -1)]
    faces = [tuple(reversed(f)) for f in grid] + [tuple(o + q for q in f) for f in grid]
    faces += [(rim[i], rim[(i + 1) % len(rim)], o + rim[(i + 1) % len(rim)], o + rim[i]) for i in range(len(rim))]
    k.mesh(near + far, faces, fin, col)


def chair(k):
    """Perching seat for the worktop height, on a carriage in the floor rail.
    Its back is what the player sees."""
    u, w, turn = CHAIR
    a, b = 12.75, 15.35
    with k.lying(z=w):
        k.sheet(rect(a, -.013, b, .013), .0010, 'void', INK)
        for s in (-1, 1):
            k.box((a, s * .013, -.01), (b, s * .040, .003), 'alloy', DARK_ALLOY, only=['+z', '+y', '-y', '+x', '-x'])
    k.cbox((u - .16, .004, w - .085), (u + .16, .034, w + .085), 'graphite', GRAPHITE, .005)
    k.lathe((u, .034, w), (0, 1, 0), [(.060, 0), (.056, .010), (.040, .018), (.040, .300)], 'graphite', GRAPHITE, n=28)
    k.lathe((u, .334, w), (0, 1, 0), [(.041, -.006), (.041, .004), (.0265, .006), (.0265, .236)], 'steel', ALLOY, n=28)
    with k.at(u, .600, w, ry=math.radians(turn)):
        # tilt mechanism, its lever, seat pan and cushion
        k.cbox((-.095, -.050, -.12), (.095, -.004, .15), 'graphite', GRAPHITE, .006)
        k.tube([(.09, -.028, .02), (.215, -.030, .02), (.250, -.030, -.01)], .0055, 'graphite', GRAPHITE, n=10, bend=.02)
        with k.lying():
            pan = fillet([(-.235, -.215), (.235, -.215), (.220, .215), (-.220, .215)], [.06, .06, .09, .09], 8)
            k.plate(pan, .014, .018, 'graphite', GRAPHITE, .004)
            k.plate(offset(pan, .010), .030, .016, 'soft', RUBBER, .003)
            k.plate(offset(pan, .008), .064, .034, 'soft', RUBBER, .012)
        with k.lying(y=-.004):
            k.sheet(pan, 0, 'graphite', GRAPHITE)
        # spine, then lumbar pad and back in one line
        k.cbox((-.034, -.046, .12), (.034, -.018, .268), 'alloy', DARK_ALLOY, .004)
        k.prism_x([(-.046, .268), (-.018, .240), (.36, .268), (.40, .282), (.40, .290)], -.034, .034, 'alloy', DARK_ALLOY, caps=True)
        for lo, hi in ((.115, .275), (.290, .575)):
            # a shell, the edge of the cushion and its crown
            backrest(k, lo, hi, 0, .012, .058, .010, 'graphite', GRAPHITE)
            backrest(k, lo, hi, .007, .002, .056, .012, 'soft', RUBBER)
            backrest(k, lo, hi, .013, -.010, .054, .018, 'soft', RUBBER)


def backrest(k, lo, hi, margin, z, bow, t, fin, col):
    """One layer of the back between the heights lo and hi, drawn in by
    `margin`, with rounded corners."""
    line = np.array(BACK_LINE)
    r = .036 - margin
    lead = [r * (1 - math.cos(math.pi / 2 * i / 5)) for i in range(6)]
    rise = lead + list(np.linspace(r, hi - lo - 2 * margin - r, 6)[1:-1]) + [hi - lo - 2 * margin - q for q in reversed(lead)]
    rows = []
    for q in rise:
        y = lo + margin + q
        short = max(0, r - min(q, hi - lo - 2 * margin - q))
        corner = r - math.sqrt(max(0, r * r - short * short))
        rows.append((y, float(np.interp(y, line[:, 0], line[:, 1])) + z, float(np.interp(y, line[:, 0], line[:, 2])) - margin - corner))
    curved(k, rows, bow, t, fin, col, 12)


# ---- the recess

def recess(k):
    """Walls and ceiling of the recess; its floor belongs to floor.py."""
    rear(k)
    for right in (True, False):
        flank(k, right)
    ceiling(k)


def dado(k, a, b, z, joints):
    """The lines every wall of the recess shares: skirting, dado, rail, head."""
    y0, y1 = RAIL
    cells = lambda lo, hi: split([(a, lo), (b, lo), (b, hi), (a, hi)], joints)
    k.sheet(rect(a, 0, b, SKIRT), z - .035, 'graphite', GRAPHITE)
    k.box((a, SKIRT, z - .05), (b, SKIRT + .008, z - .004), 'alloy', DARK_ALLOY, only=['+z', '-y', '+y'])
    k.field(cells(SKIRT + .010, DADO), z, .04, 'shell', GRAPHITE, gap=.010, bevel=.006)
    # flush rail between the two upper fields
    k.prism_x([(y0 + .006, z - .040), (y0 + .006, z - .003), (y0 + .009, z), (y0 + .020, z), (y0 + .020, z - .040)], a, b, 'alloy', ALLOY, caps=True)
    k.prism_x([(y1 - .020, z - .040), (y1 - .020, z), (y1 - .009, z), (y1 - .006, z - .003), (y1 - .006, z - .040)], a, b, 'alloy', ALLOY, caps=True)
    k.field(cells(y1, HEAD), z, .04, 'shell', PALE, gap=.010, bevel=.006)
    for (x0, lo), (x1, _), (_, hi), _ in cells(y1, HEAD) + cells(DADO, y0):
        for x in (x0 + .05, x1 - .05):
            for y in (lo + .05, hi - .05):
                k.screw(x, y, z, .0065, ALLOY)
    return cells(DADO, y0)


def rear(k):
    """Rear wall: the only name, the clock and the equipment share one left edge."""
    z = FACE
    a, b = BAY_U0 + POST, BAY_U1 - POST
    for u0, u1 in ((BAY_U0, a), (b, BAY_U1)):
        k.box((u0, 0, z - .05), (u1, CEILING + .06, z - .006), 'graphite', GRAPHITE, only=['+z', '+x', '-x'])
    middle = dado(k, a, b, z, JOINTS)
    u0, y0, racks, units = RACK
    u1, y1 = u0 + racks * RACK_W + .020, y0 + units * UNIT + .020
    bay = rounded(u0, y0, u1, y1, .008, 3)
    k.field(middle, z, .04, 'shell', SLATE, gap=.010, bevel=.006, holes={2: [bay]})
    k.sheet(rect(a, 0, b, HEAD + .04), z - .041, 'graphite', INK, [bay])
    equipment(k, bay, u0 + .010, y0 + .010, z)
    # return air over the whole width
    k.field([rect(a, HEAD, b, CEILING + .07)], z, .04, 'shell', SLATE, gap=.010, bevel=.006, holes={0: [rect(a + .10, VENT[0], b - .10, VENT[1])]})
    k.louvre(a + .10, VENT[0], b - .10, VENT[1], z - .006, pitch=.033, depth=.035, blade=.003)
    k.text('DISPATCH', .150, 'print', GRAPHITE, x=CLOCK[0], y=2.33, z=z, spacing=1.10)
    clock(k, z)


def clock(k, z):
    """Station time, clamped to the wall rail."""
    u0, u1, y, h = CLOCK
    f = z + .034
    o = rounded(u0 - .010, y - .010, u1 + .010, y + h + .010, .006, 3)
    k.plate(offset(o, -.003), f - .0008, .020, 'alloy', ALLOY, .0015, [o])
    glass(k, o, f, [(u0, y, u1, y + h, 'clock')], .8)
    for u in (u0 + .16, u1 - .16):
        k.cbox((u - .030, RAIL[0] + .012, z), (u + .030, y + .04, z + .016), 'alloy', DARK_ALLOY, .003)


UNIT, RACK_W = .04445, .500       # a 19 inch rack: one unit, pitch of the racks
STACK = [                         # each rack from the foot up: units, front
    [(2, 'fan'), (1, 'link'), (1, 'link'), (3, 'store'), (1, 'blank'), (2, 'radio'), (1, 'link')],
    [(3, 'store'), (3, 'store'), (1, 'link'), (1, 'blank'), (2, 'radio'), (1, 'blank')],
    [(2, 'fan'), (2, 'radio'), (1, 'link'), (1, 'link'), (1, 'link'), (1, 'blank'), (3, 'store')],
]


def equipment(k, bay, u0, y0, z):
    """The desk's own electronics in three racks behind the wall panel."""
    k.pocket(bay, z - .041, .26, 'void', INK, ('graphite', GRAPHITE))
    for i, stack in enumerate(STACK):
        x0, y = u0 + i * RACK_W, y0
        for n, kind in stack:
            drawer(k, x0 + .009, y + .001, x0 + RACK_W - .009, y + n * UNIT - .001, z - .045, kind)
            y += n * UNIT


def drawer(k, x0, y0, x1, y1, z, kind):
    """One drawer: front plate, pulls at both ends and what it is for."""
    c = (y0 + y1) / 2
    holes, a, b = [], x0 + .040, x1 - .040
    if kind == 'fan':
        holes = [rect(a + .02, y0 + .012, b - .02, y1 - .012)]
        k.louvre(*holes[0][0], *holes[0][2], z - .002, pitch=.0125, depth=.012, blade=.002)
    elif kind == 'store':
        holes = [rect(a, y0 + .010, b, y1 - .010)]
        k.sheet(holes[0], z - .012, 'void', INK)
        n = 12
        for i in range(n):
            p = a + (b - a) * i / n
            q = a + (b - a) * (i + 1) / n
            k.plate(rect(p + .001, y0 + .012, q - .001, y1 - .012), z - .002, .010, 'shell', SLATE, .001)
            k.box((p + .010, y0 + .022, z - .002), (q - .010, y0 + .030, z + .008), 'alloy', ALLOY)
            k.sheet(rect(p + .013, y1 - .027, p + .018, y1 - .022), z - .0012, 'signal', GREEN)
    k.plate(rect(x0, y0, x1, y1), z, .020, 'shell', GRAPHITE if kind != 'blank' else SLATE, .0015, holes)
    for s, x in ((1, x0), (-1, x1)):
        if kind != 'blank':
            k.cbox((x + s * .010, y0 + .008, z + .020), (x + s * .018, y1 - .008, z + .027), 'alloy', ALLOY, .0015)
            for y in (y0 + .010, y1 - .016):
                k.box((x + s * .011, y, z), (x + s * .017, y + .006, z + .021), 'alloy', ALLOY)
        k.screw(x + s * .028, c, z, .0035)
    if kind == 'link':
        for i in range(8):
            p = a + .012 + i * .0165
            k.sheet(rect(p, c - .0055, p + .011, c + .0055), z + .0010, 'void', INK)
            k.sheet(rect(p + .0035, c + .0085, p + .0075, c + .0105), z + .0012, 'signal', GREEN if i != 5 else ICE)
        k.text('LINK', .012, 'print', GREY, x=b - .060, y=c - .004, z=z, lift=.0006)
    elif kind == 'radio':
        k.plate(rounded(a + .010, y0 + .018, a + .130, y1 - .018, .003, 2), z + .002, .002, 'gloss', INK, .0008)
        for i in range(3):
            k.lathe((a + .170 + i * .036, c, z), (0, 0, 1), [(.0095, 0), (.0095, .012), (.0085, .013), (0, .013)], 'graphite', INK, n=20)
        k.text('RADIO', .012, 'print', GREY, x=b - .060, y=c - .004, z=z, lift=.0006)
        k.sheet(rect(b - .060, c + .014, b - .055, c + .019), z + .0012, 'signal', GREEN)


def flank(k, right):
    """Side walls of the recess, on the same lines as the rear wall."""
    if right:
        frame, a, b = k.frame((BAY_U1, 0, 0), (0, 0, 1), (0, 1, 0)), FACE, WALL - .055
    else:
        frame, a, b = k.frame((BAY_U0, 0, 0), (0, 0, -1), (0, 1, 0)), -WALL + .055, -FACE
    with frame:
        k.field(dado(k, a, b, 0, []), 0, .04, 'shell', SLATE, gap=.010, bevel=.006)
        k.field([rect(a, HEAD, b, CEILING + .07)], 0, .04, 'shell', SLATE, gap=.010, bevel=.006)
        k.sheet(rect(a - .04, 0, b + .04, CEILING + .07), -.041, 'graphite', INK)


def ceiling(k):
    """Dropped ceiling. Behind its rear edge a cove washes the wall."""
    a, b, w1 = BAY_U0, BAY_U1, 2.22
    with k.overhead(CEILING):
        k.field(split([(a, COVE), (b, COVE), (b, w1), (a, w1)], JOINTS), 0, .045, 'shell', PANEL, gap=.010, bevel=.006)
        k.sheet(rect(a, COVE + .02, b, w1 - .02), -.04, 'graphite', INK)
        k.box((a, COVE - .006, -.06), (b, COVE + .004, .018), 'graphite', GRAPHITE)
    with k.overhead(BAY_Y - .012, .69):
        k.channel_light(a + .08, -.020, b - .08, .020, 0, DAY, 95, depth=.005, gain=.8)


def build(k):
    with k.gate():
        recess(k)
        desk(k)
        display(k, BERTH, 'berth', EDGE - 1.015)
        display(k, TRAFFIC, 'traffic', EDGE - STEP - 1.015)
        microphone(k)
        chair(k)
        # what the displays give to the desk in front of them
        for u, y, w, W, H, turn in (BERTH, TRAFFIC):
            k.light('area', (u, y, w + .02), (0, -.35, 1), COOL, 2.2, size=W, size_y=H)
