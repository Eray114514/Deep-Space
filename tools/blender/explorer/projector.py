"""The projector worn on the left forearm: a terminal and, at the end toward
the hand, an optical head. Its tube lies across the arm in a cradle, looking
over the far edge and a little up, so that with the terminal before the eyes it
throws its light away from them, up into the air ahead; raised, a barrel slides out.

It is looked at from a forearm's length, so it is made in its own frame, three
times life size: every tolerance of the common mesher is then a third as large.
x runs along the arm to the hand, y is the reader's up, z out of the face, in
millimetres from the arm's axis. src/surface/explorer/wrist.js has the same frame.
"""
import inspect
from field import *
import crisp, limbs
from soma import SHOULDER, UPPER, R2

K = 3.
MM = F(1000 / K)
AT, TILT = .162, .020            # from the elbow, and how far the face leans back to it
# The tube: a place on its middle line, how far it looks up, and where along it
# the front of the barrel is, modelled drawn out
SEAT, PITCH, TIP = (27.5, 0., 75.), 18., 33.
_c, _s = np.cos(np.radians(PITCH)), np.sin(np.radians(PITCH))
AIM = np.array([[1, 0, 0], [0, _s, -_c], [0, _c, _s]], F)              # rows: its own x, y (down into the arm) and the way it looks

# the left arm as it is bound
_limb = np.array([[R2, R2, 0], [-R2, R2, 0], [0, 0, 1]], F)            # columns: inward, back up the arm, behind
_turn = np.array([[-np.sin(TILT), 0, -np.cos(TILT)], [-np.cos(TILT), 0, np.sin(TILT)], [0, 1, 0]], F)
TURN = _limb @ _turn
ORIGIN = V(-SHOULDER[0], SHOULDER[1], 0) + _limb @ V(0, -(UPPER + AT), 0)

PARTS, MADE, TEXT = {}, {}, {}


def common():
    """The text all the parts share: when it changes they are all made again."""
    whole = open(__file__, encoding='utf8').read()
    for t in TEXT.values():
        whole = whole.replace(t, '')
    return whole + inspect.getsource(limbs.gauntlet_form)


def put(name, material, bone, make_it):
    def made(detail=1.):
        r = crisp.kept(name, make_it, common(), TEXT[name])
        return dict(r, v=(r['v'] @ TURN.T + ORIGIN).astype(F), n=(r['n'] @ TURN.T).astype(F), material=material, bone=bone, flip=True, small=True, raw=0)
    MADE[name] = made


def part(name, material, lo, hi, tris, h=.0012, bone='forearm'):
    """Cut from the solid."""
    def keep(fn):
        def carved():
            r = crisp.carve(lambda p: fn(p * MM) / MM, [v / MM for v in lo], [v / MM for v in hi], h, tris)
            return dict(r, v=r['v'] / F(K))
        TEXT[name] = inspect.getsource(fn)
        put(name, material, bone, carved)
        return fn
    return keep


def lathe(name, material, bone='forearm'):
    """Turned, about the tube's middle line: the function gives the profile, how many sides, and the notches."""
    def keep(fn):
        def cut():
            r = crisp.turned(*fn())
            return dict(r, v=(r['v'] @ AIM + V(*SEAT)).astype(F) / F(1000), n=(r['n'] @ AIM).astype(F))
        TEXT[name] = inspect.getsource(fn)
        put(name, material, bone, cut)
        return fn
    return keep


# What it stands on -------------------------------------------------------------
def under(q):
    """How far above the gauntlet's plate, its raised middle included."""
    s = q / F(1000)
    c, n = F(np.cos(TILT)), F(np.sin(TILT))
    a = np.stack([s[:, 2] * c + s[:, 0] * n, F(UPPER + AT) + s[:, 0] * c - s[:, 2] * n, s[:, 1]], 1)
    form = limbs.gauntlet_form(a)
    az, t = np.abs(a[:, 2]), a[:, 1]
    G0, G1 = limbs.G0, limbs.G1
    step = rounded(t, az, [(G0 + .006, -.2), (G0 + .006, .016), (G0 + .030, .027), (G1 - .052, .024), (G1 - .030, .012), (G1 - .030, -.2)], .003)
    return np.minimum(form, np.maximum(form - F(.0036), step)) * F(1000), form * F(1000)


def rect(q, x0, x1, y0, y1, r):
    c = np.stack([np.abs(q[:, 0] - F((x0 + x1) / 2)) - F((x1 - x0) / 2 - r), np.abs(q[:, 1] - F((y0 + y1) / 2)) - F((y1 - y0) / 2 - r)], 1)
    return np.linalg.norm(np.maximum(c, 0), axis=1) + np.minimum(c.max(1), 0) - F(r)


def disc(q, c, r):
    return np.hypot(q[:, 0] - F(c[0]), q[:, 1] - F(c[1])) - F(r)


def along(q):
    """In the tube's own axes."""
    return (q - V(*SEAT)) @ AIM.T


def pocket(d, region, z, top, depth, lip=0., r=.15):
    """Let into a flat from above, with its rim broken."""
    hole = np.maximum(region, F(top - depth) - z)
    if lip:
        hole = np.minimum(hole, np.maximum(region - F(lip) + (F(top) - z), F(top - lip) - z))
    return smax(d, -hole, r)


def slab(outline, z, lo, hi, edge, r=.2):
    return cmax(cmax(outline, z - F(hi), edge, r), F(lo) - z, .3, r)


CASE = [(-50, -20), (-42, -29.5), (8.3, -29.5), (8.3, 29.5), (-42, 29.5), (-50, 20)]
HEAD = [(9.5, -29.5), (36, -29.5), (46, -19), (46, 19), (36, 29.5), (9.5, 29.5)]
ALL = [(-50, -20), (-42, -29.5), (36, -29.5), (46, -19), (46, 19), (36, 29.5), (-42, 29.5), (-50, 20)]
TOP, DECK = 72.5, 70.5
GLASS = (-41.5, .5, -14., 25.8)
KEYS = [(-34.6, 12.6), (-20.5, 12.6), (-6.4, 12.6)]
KEY_Y = (-26.4, -18.0)
SCREWS = [(-45.0, 20.6, TOP), (-45.0, -20.6, TOP), (13.4, 25.4, DECK), (40.6, 20.6, DECK), (12.6, -21.4, DECK), (41.6, -20.0, DECK)]
WINDOW = (15.0, 37.0, -26.4, -18.6)
GLAND = 13.0                     # where the lead leaves


def drafted(q, pts, r, top):
    """A block whose sides lean in a little toward the top."""
    return (rounded(q[:, 0], q[:, 1], pts, r) - (F(top) - q[:, 2]) * F(.085)) * F(.996)


def bored(d, q, top):
    for x, y, z in SCREWS:
        if z == top:
            d = pocket(d, disc(q, (x, y), 2.15), q[:, 2], top, 2.0, .35, .1)
    return d


@part('wrist-case', 'anodised', (-54, -36, 44), (12, 36, 75), 3600)
def case(q):
    x, y, z = q[:, 0], q[:, 1], q[:, 2]
    low, _ = under(q)
    d = cmax(drafted(q, CASE, 1.2, TOP), z - F(TOP), 1.5, .25)
    d = smax(d, F(2.4) - low, .2)
    # the line the lid closes on, and the step under it
    d = seam(d, z - F(66.8), .55, 1.1, .12)
    d = cut(d, np.maximum(np.abs(z - F(61.6)) - F(1.5), np.abs(x + F(21)) - F(17)), .9, .25)
    d = pocket(d, rect(q, *GLASS, 2.2), z, TOP, 1.9, .9)
    d = pocket(d, rect(q, GLASS[0], GLASS[1], *KEY_Y, 1.6), z, TOP, 2.2, .5)
    # fins to lose heat by, at the end away from the hand
    for k in range(7):
        v = np.abs(y - F(-14.4 + 3.3 * k)) - F(.72)
        d = smax(d, -np.maximum(np.maximum(v, x + F(44.4)), F(63.6) - z), .15)
    # a boss for the lead
    boss = np.maximum(np.hypot(y - F(GLAND), z - F(66.6)) - F(4.9), np.abs(x + F(49.5)) - F(1.6))
    d = smin(d, boss, .4)
    d = bored(d, q, TOP)
    # finger grips down both sides
    k = (x + F(21)) / F(2.4)
    grip = np.maximum(np.maximum(np.abs(k - np.round(k)) * F(2.4) - F(.55), np.abs(x + F(21)) - F(9)), np.abs(z - F(69.6)) - F(1.5))
    return smax(d, -np.maximum(grip, -(rounded(x, y, CASE, 1.2) + F(.5))), .15)


@part('wrist-gasket', 'rubber', (-54, -36, 44), (50, 36, 76), 520)
def gasket(q):
    """Between the terminal and the head, and under both."""
    x, y, z = q[:, 0], q[:, 1], q[:, 2]
    low, _ = under(q)
    a = np.maximum(np.maximum(np.abs(x - F(8.9)) - F(1.2), np.abs(y) - F(28.9)), z - F(70.0))
    a = np.maximum(a, F(1.4) - low)
    b = np.maximum(np.maximum(rounded(x, y, ALL, 1.2) - F(.6), np.abs(low - F(1.7)) - F(.9)), z - F(66))
    return np.minimum(a, b)


@part('wrist-head', 'machined', (8, -36, 44), (50, 36, 95), 3400)
def head(q):
    x, y, z = q[:, 0], q[:, 1], q[:, 2]
    low, _ = under(q)
    d = cmax(drafted(q, HEAD, 1.2, DECK), z - F(DECK), 1.4, .25)
    d = pocket(d, rect(q, *WINDOW, 3.8), z, DECK, 1.8, .7)
    d = seam(d, z - F(64.6), .55, 1.1, .12)
    d = bored(d, q, DECK)
    # let in at the end toward the hand
    d = smax(d, -np.maximum(np.maximum(np.abs(y) - F(12.5), np.abs(z - F(59.0)) - F(3.2)), F(44.2) - x), .3)
    for k in range(3):
        d = smin(d, box(q, (44.6, 0, 56.8 + 2.2 * k), (1.6, 11.6, .55), .2), .15)
    # the cradle: two cheeks a little over the middle of the tube, and a band that holds it down
    t = along(q)
    u, v, s = np.abs(t[:, 0]), t[:, 1], t[:, 2]
    r = np.hypot(u, v)
    cheek = cmax(cmax(u - F(17.7), np.abs(s + F(3.5)) - F(9.5), 2.2, .3), F(-2.2) - v, .7, .15)
    cheek = np.maximum(cheek, F(58) - z)
    cheek = smax(cheek, -np.maximum(np.maximum(np.abs(s + F(3.5)) - F(5.6), F(16.6) - u), np.abs(v - F(3.6)) - F(2.2)), .2)
    band = cmax(r - F(16.3), np.abs(s + F(3.5)) - F(2.5), .6, .15)
    band = np.maximum(band, v - F(6))
    ear = cmax(np.maximum(cmax(u - F(17.7), np.abs(s + F(3.5)) - F(3.7), 1.0, .2), F(12) - u), np.abs(v + F(3.6)) - F(1.4), .45, .12)
    hold = np.minimum(cheek, np.minimum(band, ear))
    bolt = np.hypot(u - F(16.2), s + F(3.5))
    hold = smax(hold, -np.maximum(bolt - F(1.0), v + F(4.1)), .08)
    d = smin(d, hold, .5)
    # room for the tube, and for what slides out of it
    d = smax(d, -np.maximum(r - F(13.9), F(-18.5) - s), .12)
    d = smax(d, -np.maximum(r - F(14.4), F(8.5) - s), .25)
    return smax(d, F(2.4) - low, .2)


def teeth(count, deep, lo, hi):
    """A grip cut round between two places along it."""
    a = ((np.arange(count)[:, None] + V(-.24, -.14, .14, .24)) * 2 * np.pi / count).ravel()
    def notch(a, r, z):
        t = np.abs((a * count / (2 * np.pi) + .5) % 1 - .5)
        return np.where((z > lo) & (z < hi), r - deep * (t < .19), r)
    return a, notch


@lathe('wrist-tube', 'anodised')
def tube_body():
    """What the barrel runs in: a cap behind, fins to lose heat by, and a plain front."""
    out = [(0, -15.6), (6.4, -15.6), (6.7, -16.6), (11.6, -16.6), (13.3, -15.2), (13.3, -14.4)]
    for k in range(3):
        a = -13.6 + 2.1 * k
        out += [(13.3, a - .2), (11.5, a), (11.5, a + .9), (13.3, a + 1.1)]
    return out + [(13.7, -6.6), (13.7, .2), (13.2, .6), (13.2, 1.2)], 64


@lathe('wrist-focus', 'rubber')
def focus():
    """Turned to bring the picture nearer."""
    return [(13.1, .9), (14.5, 1.1), (14.9, 1.6), (14.9, 7.6), (14.5, 8.1), (13.1, 8.3)], *teeth(40, .75, 1.4, 7.8)


@lathe('wrist-collar', 'machined')
def collar():
    """The ring the barrel comes out of."""
    return [(13.0, 8.0), (13.9, 8.2), (13.9, 11.6), (13.3, 12.3), (12.1, 12.3), (11.85, 11.9), (11.85, 6)], 64


@lathe('wrist-barrel', 'machined', 'projector')
def barrel():
    """Drawn out, with a groove for the ring that glows and two that are only wear for the slide."""
    out = [(11.6, -1.)]
    for k in (14.6, 16.4):
        out += [(11.6, k - .26), (11.25, k - .2), (11.25, k + .2), (11.6, k + .26)]
    return out + [(11.6, 20.0), (11.0, 20.2), (11.0, 22.4), (11.6, 22.6), (11.6, TIP - 8.3)], 64


@lathe('wrist-glow', 'signal', 'projector')
def glow():
    return [(10.9, 20.1), (11.35, 20.4), (11.35, 22.2), (10.9, 22.5)], 48


@lathe('wrist-hood', 'anodised', 'projector')
def hood():
    """Round the glass, stepped down to it so that no light is thrown back."""
    t = TIP
    return [(11.4, t - 8.6), (12.7, t - 8.3), (13.0, t - 7.8), (13.0, t - 5.4), (12.6, t - 5.2), (12.6, t - 4.6), (13.0, t - 4.4), (13.0, t - .7), (12.5, t),
            (11.7, t), (11.5, t - 1.2), (11.0, t - 1.2), (10.8, t - 2.4), (10.3, t - 2.4), (10.1, t - 4.4)], 64


@lathe('wrist-lens', 'lens', 'projector')
def lens():
    r = np.linspace(10.2, 0, 8)
    return [(k, TIP - 33.6 + (31.2**2 - k * k)**.5) for k in r], 42


@part('wrist-window', 'lens', (13, -29, 66), (39, -16, 72), 120)
def window(q):
    return cmax(np.maximum(rect(q, *WINDOW, 3.8) + F(.12), F(68.0) - q[:, 2]), q[:, 2] - F(69.5), .25, .08)


@part('wrist-pane', 'pane', (-43, -16, 69), (2, 28, 73), 120)
def pane(q):
    return cmax(np.maximum(rect(q, *GLASS, 2.2) + F(.12), F(70.2) - q[:, 2]), q[:, 2] - F(71.6), .3, .08)


@part('wrist-keys', 'rubber', (-43, -28, 69), (2, -16, 75), 480)
def keys(q):
    x, y, z = q[:, 0], q[:, 1], q[:, 2]
    out = None
    for c, w in KEYS:
        d = np.maximum(rect(q, c - w / 2, c + w / 2, KEY_Y[0] + .6, KEY_Y[1] - .6, 1.3), F(69.8) - z)
        dish = z - F(73.1) - ((x - F(c))**2 / F(150) + (y - F(-22.2))**2 / F(60)) * F(.8)
        d = cmax(d, dish, .55, .15)
        out = d if out is None else np.minimum(out, d)
    return out


@part('wrist-screws', 'machined', (-49, -24, 67), (45, 29, 75), 960, .0007)
def screws(q):
    out = None
    for x, y, z in SCREWS:
        h = q[:, 2] - F(z)
        r = disc(q, (x, y), 0)
        d = np.maximum(cmax(r - F(1.75), h + F(.45), .35, .1), F(-2.3) - h)
        u, v = q[:, 0] - F(x), q[:, 1] - F(y)
        c, s = F(np.cos(x)), F(np.sin(x))
        u, v = u * c - v * s, u * s + v * c
        hexa = np.maximum(np.abs(u), np.abs(u) * F(.5) + np.abs(v) * F(.866)) - F(.88)
        d = smax(d, -np.maximum(hexa, F(-1.6) - h), .08)
        out = d if out is None else np.minimum(out, d)
    return out


CLAWS = (-31., 27.)


@part('wrist-claws', 'machined', (-54, -60, -6), (50, 60, 68), 1500)
def claws(q):
    """What holds it: a plate under it, and two arms a side over the edges of the gauntlet."""
    x, y, z = q[:, 0], q[:, 1], q[:, 2]
    low, form = under(q)
    plate = cmax(rounded(x, y, ALL, 1.2) - F(2.6), np.abs(low - F(1.15)) - F(.95), .4, .12)
    plate = np.maximum(plate, F(35) - z)
    out = np.maximum(plate, F(27.) - np.abs(y) - np.where(np.abs(x) > 40, 40, 0))
    for c in CLAWS:
        w = np.abs(x - F(c))
        # narrower as it goes down
        arm = np.maximum(w - F(4.6) - np.clip((z - F(20)) * F(.075), 0, 3), F(9.) - z)
        arm = np.maximum(arm, F(24) - np.abs(y))
        d = cmax(np.abs(form - F(1.7)) - F(1.35), arm, .8, .2)
        slot = np.maximum(w - F(1.5), np.abs(z - F(36)) - F(5.5))
        d = smax(d, -np.maximum(slot, F(20) - np.abs(y)), .2)
        head = np.hypot(x - F(c), (z - F(17.5)) * F(1.09))
        d = smin(d, np.maximum(cmax(head - F(3.1), form - F(4.6), .5, .12), F(.4) - form), .15)
        d = smax(d, -np.maximum(np.maximum(head - F(1.4), F(3.2) - form), F(20) - np.abs(y)), .1)
        out = np.minimum(out, d)
    return out


@part('wrist-release', 'orange', (-34, -44, 48), (-6, -28, 68), 340, .001)
def release(q):
    """The tab that lets it off the arm, on the side toward the wearer."""
    x, y, z = q[:, 0] + F(20), q[:, 1], q[:, 2]
    d = box(q, (-20, -34.0, 61.6), (7.2, 2.2, 1.35), .5)
    k = x / F(1.9)
    return smax(d, -np.maximum(np.maximum(np.abs(k - np.round(k)) * F(1.9) - F(.42), F(62.55) - z), np.abs(x) - F(5)), .12)


PLUG = (-85., 15.)
LEAD = [(-49, GLAND, 66.6), (-56, GLAND, 67.0), (-63, 13.4, 68.6), (-69, 14.0, 71.2), (-75, 14.6, 73.2), (-80.5, 14.9, 73.0), (-84.2, 15, 70.6), (-85, 15, 66.5), (-85, 15, 61.5)]


def lead_line(q):
    pts = np.array(LEAD, float)
    fine = []
    for i in range(len(pts) - 1):
        a, b, c, d = pts[max(i - 1, 0)], pts[i], pts[i + 1], pts[min(i + 2, len(pts) - 1)]
        for t in np.linspace(0, 1, 5)[:-1]:
            fine.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    return tube(q, fine + [pts[-1]], 0)


@part('wrist-lead', 'rubber', (-94, 4, 54), (-47, 25, 78), 1200, .001)
def lead(q):
    d, s = lead_line(q)
    total = 47.
    cable = d - F(2.25) - F(.10) * np.cos(s * F(2 * np.pi / 1.5))
    # a ribbed sleeve at the end that bends most
    boot = np.maximum(d - F(3.7) + s * F(.085), np.maximum(s - F(15), F(.5) - s))
    k = s / F(2.3)
    boot = smax(boot, -np.maximum(np.abs(k - np.round(k)) * F(2.3) - F(.42), F(2.5) - d), .15)
    return smin(cable, boot, .3)


@part('wrist-plug', 'machined', (-94, 5, 54), (-47, 25, 78), 900, .0008)
def plug(q):
    x, y, z = q[:, 0] - F(PLUG[0]), q[:, 1] - F(PLUG[1]), q[:, 2]
    low, _ = under(q)
    r = np.hypot(x, y)
    a = np.arctan2(y, x) / F(2 * np.pi / 22)
    flange = cmax(rounded(np.abs(x), np.abs(y), [(-9, -9), (7.2, -9), (7.2, 4.2), (4.2, 7.2), (-9, 7.2)], .8), low - F(1.7), .4, .12)
    nut = cmax(cmax(r - F(5.0), z - F(68.6), .6, .12), F(63) - z, .4, .12)
    nut = smax(nut, -np.maximum(np.abs(a - np.round(a)) * F(2 * np.pi / 22 * 5.) - F(.38), F(4.55) - r), .1)
    d = np.minimum(np.maximum(flange, F(-.4) - low), np.minimum(nut, np.maximum(r - F(4.0), np.maximum(z - F(69.6), F(-.4) - low))))
    for sx, sy in ((5.1, 5.1 - 1.2), (-5.1, -5.1 + 1.2)):
        d = smax(d, -np.maximum(np.hypot(x - F(sx), y - F(sy)) - F(.8), F(.6) - low), .1)
    # the gland where the lead leaves the terminal
    r = np.hypot(q[:, 1] - F(GLAND), z - F(66.6))
    a = np.arctan2(q[:, 1] - F(GLAND), z - F(66.6)) / F(np.pi / 3)
    hexa = r * np.cos((a - np.round(a)) * F(np.pi / 3))
    return np.minimum(d, cmax(hexa - F(4.2), np.abs(q[:, 0] + F(52.4)) - F(1.5), .4, .12))
