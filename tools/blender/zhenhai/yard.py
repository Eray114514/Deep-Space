"""General arrangement of the Zhenhai orbital dockyard.

Station frame, metres. +Z is nadir: the twin launch rail points at the sea.
+Y is up for a pilot in berth D04, +X to starboard. The crown carries the
city, the command sail and three radiator vanes on its zenith side. Three
building arms hang from its rim and close round the rail like a claw, with
a capital hull in the cradle of each, braced by a triangle of tie beams.
The harbour keeps hang under the crown between the arms.
"""
import os
import math
import json
from pathlib import Path
import numpy as np
from kit import Frame, Soup, face_frame, unit, loft, cap, shade
from surfaces import (P, WARM, COOL, AMBER, WHITE, RED, GREEN, skin, flood, glazing, trench,
                      chamfer_box, lattice, containers)
from envelope import casing, coupling, way, soffit, spar

BLOCK = bool(os.environ.get('ZH_BLOCK'))
ARMS = [math.radians(90 + 120 * k) for k in range(3)]
GAPS = [math.radians(270 + 120 * k) for k in range(3)]
CROWN_R = 14500.
CEILING = 600.
RAIL_Z = 81000.
# Harbour keeps: centre radius, half length, half depth, nadir face.
KEEP_R, KEEP_HALF, KEEP_DEEP, KEEP_Z = 5566., 3000., 950., 2000.
GALLERY_DEPTH = 90.
BAY_PITCH = 420.
# Door centre of berth D04, on the middle gallery of the keep opposite arm 0.
GATE = dict(x=BAY_PITCH / 2, y=-KEEP_R - KEEP_DEEP + 816., z=KEEP_Z - GALLERY_DEPTH)

STRIP = np.array([1., .80, .56, -1.], 'f')
CYAN = np.array([.30, .78, 1., -1.], 'f')
FIELD = np.array([.10, .30, .78, -1.], 'f')
WORK = np.array([.80, .90, 1., -2.], 'f')
ICE = (.55, .86, 1.)
ZEN = np.array([0., 0., -1.])
NAD = np.array([0., 0., 1.])


def radial(phi):
    return np.array([math.cos(phi), math.sin(phi), 0.])


def tangent(phi):
    return np.array([-math.sin(phi), math.cos(phi), 0.])


def spin(phi):
    """Rotation about the rail by phi."""
    c, s = math.cos(phi), math.sin(phi)
    return np.array([[c, -s, 0.], [s, c, 0.], [0., 0., 1.]])


def write_gate():
    """Shared with the runtime bay record and the hangar team."""
    path = Path(__file__).resolve().parents[3] / 'assets-src' / 'zhenhai' / 'build'
    path.mkdir(parents=True, exist_ok=True)
    (path / 'gate.json').write_text(json.dumps(GATE))


def armour(s, base, depth=10.):
    """Casing swept along a structural member."""
    def draw(p):
        if BLOCK:
            s.rect(p, 0, 0, p.w, p.h, 0, base)
            return
        casing(s, p, base, depth)
    return draw


def plated(s, base, module=90., **kw):
    return lambda f, w, h: skin(s, f, w, h, base, module=module, **kw)


def flat(s, coat):
    return lambda p, w=None, h=None: s.rect(p, 0, 0, p.w if w is None else w, p.h if h is None else h, 0, coat)


def pit(s, p, a0, b0, a1, b1, depth, wall, floor=None, sides='0123'):
    """Recess below a patch: walls facing inward and an optional floor."""
    c = [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]
    for i in range(4):
        if str(i) not in sides:
            continue
        (xa, ya), (xb, yb) = c[i], c[(i + 1) % 4]
        s.add(np.array([p.at(xa, ya, 0), p.at(xb, yb, 0), p.at(xb, yb, -depth), p.at(xa, ya, -depth)])[None], wall)
    if floor is not None:
        s.rect(p, a0, b0, a1, b1, -depth, floor)


def canyon(s, p, f0, f1, depth, rng, glow=.5, light=STRIP):
    """Service canyon along v between fractions of the patch width: plant,
    pipe mains, bridges and line lights. Neighbouring patches join."""
    w, h = p.w, p.h
    a0, a1 = f0 * w, f1 * w
    cw = a1 - a0
    if BLOCK:
        s.rect(p, a0, 0, a1, h, 0, P['graphite'])
        return
    pit(s, p, a0, 0, a1, h, depth, P['dark'], P['graphite'], sides='13')
    g = p.moved(a0, 0, -depth)
    r = cw * .035
    for k in range(4):
        x = cw * (.16 + .68 * k / 3)
        rr = r * rng.uniform(.6, 1.3)
        s.tube(g.at(x, 0, rr * 1.4), g.at(x, h, rr * 1.4), rr,
               [P['pale'], P['steel'], P['hull2'], P['oxide']][int(rng.integers(0, 4))], seg=6, caps=False)
    if rng.random() < .6:
        bh = h * rng.uniform(.2, .5)
        y = rng.uniform(.05, .45) * h
        x = rng.uniform(.1, .5) * cw
        s.slab(g, x, y, x + cw * rng.uniform(.25, .4), y + bh, 0, depth * rng.uniform(.4, .8), P['hull2'], inset=depth * .05)
    if rng.random() < .4:
        y = rng.uniform(.2, .8) * h
        s.slab(p, a0, y - cw * .07, a1, y + cw * .07, -depth * .3, 0, P['hull2'], bottom=True)
    if rng.random() < glow:
        for a, sign in ((a0 + 2., 1), (a1 - 2., -1)):
            q = np.array([p.at(a, h * .08, -depth * .30), p.at(a, h * .92, -depth * .30), p.at(a, h * .92, -depth * .42),
                          p.at(a, h * .08, -depth * .42)])
            s.add((q if sign > 0 else q[::-1])[None], light)
        s.lamp(p.at((a0 + a1) * .5, h * .5, -depth * .25), -p.n, WARM, 1.2, max(cw, depth) * 3.2)
        s.sprite(p.at((a0 + a1) * .5, h * .5, -depth * .4), p.n, AMBER, cw * .02, 3)


def mouth(s, p, depth, rng, lip=None):
    """Blind recess with a seated blast shutter. Only D04 is operable."""
    w, h = p.w, p.h
    if BLOCK:
        s.rect(p, 0, 0, w, h, 0, P['graphite'])
        return
    lip = min(w, h) * .09 if lip is None else lip
    # Follow the tapered patch all the way around. Building a single slab
    # across this outline would hide the jambs and turn it into a flat lid.
    def rim(inset, z):
        return p.at([inset, w-inset, w-inset, inset], [inset, inset, h-inset, h-inset], z)
    last = rim(0, 0)
    for offset, level, coat in [(.22, .74, 'rail'), (.37, .82, 'pale'), (.79, .82, 'hull2'),
                                (.94, .73, 'steel'), (1., .36, 'graphite'), (1., -.26, 'rail'),
                                (1.32, -.26, 'oxide'), (1.46, -.41, 'dark')]:
        r = rim(offset*lip, level*lip)
        s.add(np.stack([last, np.roll(last,-1,0), np.roll(r,-1,0), r], axis=1), P[coat])
        last = r
    pad = 1.46*lip
    pit(s, p.moved(0, 0, -.41*lip), pad, pad, w-pad, h-pad, depth-.41*lip, P['dark'], P['gap'])
    for side in (-1, 1):
        y = pad if side < 0 else h-pad
        lo, hi = sorted((y, h*.5+side*.12*lip))
        s.slab(p, pad, lo, w-pad, hi, -depth, -depth*.83, P['dark'], inset=lip*.16)
        for stripe, coat in ((.44, P['rail']), (.62, STRIP)):
            b = y-side*lip*stripe
            s.rect(p, pad*1.35, b-.046*lip, w-pad*1.35, b+.046*lip, -depth*.82, coat)
        for i in (.16, .28, .72, .84):
            s.slab(p, w*i-lip*.54, lo+.12*lip, w*i+lip*.54, hi-.12*lip,
                   -depth*.85, -depth*.55, P['rail'], inset=lip*.08, cap=P['hull2'])
    s.lamp(p.at(w * .5, h * .5, depth * .6), -p.n, COOL, 1.6, max(w, h) * 1.6)
    for a in (lip * .5, w - lip * .5):
        for b in (lip * .5, h - lip * .5):
            s.sprite(p.at(a, b, lip), p.n, GREEN if rng.random() < .7 else RED, lip * .12, 0)


def legend(s, centre, right, up, w, h, row, lift=0., coat=None):
    """Stencil quad read from outside: finish kind 4 + row of LEGENDS."""
    coat = P['white'] if coat is None else coat
    centre, right, up = np.asarray(centre, 'd'), unit(right), unit(up)
    n = np.cross(right, up)
    c = centre + n * lift
    q = [c - right * w * .5 - up * h * .5, c + right * w * .5 - up * h * .5, c + right * w * .5 + up * h * .5,
         c - right * w * .5 + up * h * .5]
    s.add(np.array(q), (*coat[:3], 4. + row), uv=[[0, 0], [1, 0], [1, 1], [0, 1]])


# ---------------------------------------------------------------- arms
# Straight members and hard knuckles: shoulder strut, building way, tine.
KNUCKLES = (9000., 44000.)
ARM_KZ = [-1500., 9000., 44000., 66000., 70000.]
ARM_KR = [10500., 15500., 15500., 8100., 7000.]
ARM_KW = [7400., 6400., 5200., 1000., 30.]
ARM_KD = [2500., 2900., 2400., 520., 20.]


def arm_size(z):
    return (float(np.interp(z, ARM_KZ, ARM_KR)), float(np.interp(z, ARM_KZ, ARM_KW)), float(np.interp(z, ARM_KZ, ARM_KD)))


def arm_ring(phi, z, grow=1.):
    """Section ring of a building arm: eight facets, outer crest first."""
    r, w, d = arm_size(z)
    w, d = w * .5 * grow, d * .5 * grow
    er, et = radial(phi), tangent(phi)
    prof = [(-.52 * w, d), (.52 * w, d), (w, .12 * d), (w, -.30 * d), (.70 * w, -d), (-.70 * w, -d),
            (-w, -.30 * d), (-w, .12 * d)]
    return np.array([er * (r + b) + et * a + (0, 0, z) for a, b in prof])


def arm(index):
    s = Soup('Arm%d' % index, 101 + index)
    rng = s.rng
    phi = ARMS[index]
    er, et = radial(phi), tangent(phi)
    zs = np.unique(np.concatenate([np.linspace(ARM_KZ[i], ARM_KZ[i + 1], n) for i, n in enumerate((15, 48, 34, 8))]))
    rings = np.array([arm_ring(phi, z) for z in zs])
    plain = armour(s, P['hull'], 18.)
    pale = armour(s, P['pale'], 21.)
    wall = armour(s, P['hull2'])

    def crest(p, i):
        # The canyon stops short of the arm number and the yard name.
        if p.w < 1100 or BLOCK or 12600. < zs[i] < 21400.:
            plain(p)
            return
        plain(p.sub(0, 0, .41, 1))
        canyon(s, p, .41, .59, 170., rng, glow=.55)
        plain(p.sub(.59, 0, 1, 1))

    def bevel(p, i, far):
        pale(p)
        if p.w > 420 and not BLOCK:
            a = p.w * (.93 if far else .07)
            s.rect(p, a - 9, 0, a + 9, p.h, 26., STRIP)
            # Service train tracks on the shoulders of the ways. Transfer
            # stations stand above the armour, between the pressure joints.
            if 11400 < zs[i] < 41200:
                a = p.w * (.66 if far else .34)
                s.slab(p, a-115, 0, a+115, p.h, 0, 52, P['graphite'], inset=14)
                for side in (-1, 1):
                    x = a + 70 * side
                    s.slab(p, x-12, 0, x+12, p.h, 48, 71, P['steel'])
                if i % 8 in (2, 3):
                    s.slab(p, a-240, 0, a+240, p.h, 10, 168, P['dark'], inset=36)
                    s.slab(p, a-176, 12, a+176, p.h-12, 168, 206, P['pale'], inset=18)
                    s.rect(p, a-127, 35, a+127, p.h-35, 207, P['glass_cool'])
                    s.sprite(p.at(a, p.h*.5, 245), p.n, ICE, 16., 0)
                elif i % 4 == 0:
                    s.slab(p, a-198, 180, a+198, 245, 0, 106, P['hull2'], inset=12)
                    s.rect(p, a-165, 196, a+165, 229, 107, P['orange'])
                else:
                    s.rect(p, a-9, 24, a+9, p.h-24, 53, CYAN)

    def edge(p, i):
        """City wall along the arm's rim. u runs across the wall."""
        if p.w < 520 or BLOCK:
            wall(p)
            return
        z = zs[i]
        if i % 9 == 4 and KNUCKLES[0] + 2500 < z < KNUCKLES[1] - 2500:
            wall(p.sub(0, 0, .2, 1))
            mouth(s, p.sub(.2, .08, .7, .92).turned(), 240., rng)
            wall(p.sub(.2, 0, .7, .08))
            wall(p.sub(.2, .92, .7, 1))
            wall(p.sub(.7, 0, 1, 1))
            return
        wall(p.sub(0, 0, .30, 1))
        g = p.sub(.30, 0, .58, 1).turned()
        glazing(s, g, g.w, g.h, warm=(i // 6) % 3 != 1, mullion=58.)
        wall(p.sub(.58, 0, 1, 1))
        if i % 2 == 0:
            s.sprite(p.at(p.w * .97, 0, 40), p.n, WHITE, 11., 0)

    def inner(p, i, middle):
        if BLOCK:
            s.rect(p, 0, 0, p.w, p.h, 0, P['dark'])
            return
        way(s, p, i, P['dark'], middle)
        if BLOCK or p.w < 900:
            return
        if middle:
            for f in (.16, .84):
                a = f * p.w
                s.slab(p, a - 45, 0, a + 45, p.h, 0, 70., P['rail'])
            if i % 5 == 2:
                o = p.at(p.w * .5, p.h * .5, 120.)
                s.lamp(o, p.n, COOL, 2.4, 3600.)
                s.sprite(o, p.n, WHITE, 16., 0)
        elif i % 3 == 1:
            a = p.w * .5
            s.rect(p, a - 10, p.h * .1, a + 10, p.h * .9, 30., WORK)

    def dress(p, i, j):
        if j == 0:
            crest(p, i)
        elif j in (1, 7):
            bevel(p, i, j == 1)
        elif j in (2, 6):
            edge(p, i)
        else:
            inner(p, i, j == 4)
    loft(s, rings, dress)
    # Knuckle housings over both joints, each with a lit girdle.
    for kz in KNUCKLES:
        prof = ((-1900, 1.02), (-1500, 1.26), (-260, 1.26), (-200, 1.19), (200, 1.19), (260, 1.26), (1500, 1.26), (1900, 1.02))
        collar = np.array([arm_ring(phi, kz + dz, g) for dz, g in prof])
        def shoulder(p, i, j):
            if i == 3 and not BLOCK:
                coupling(s, p, CYAN)
            elif i in (1, 5):
                pale(p)
                if not BLOCK:
                    for x in (.12, .68) if p.w > 2200 else (.39,):
                        spar(s, p, x*p.w, (x+.18)*p.w, 105, P['hull'], 0, p.h, 212)
                    y = p.h*(.92 if i == 1 else .08)
                    s.slab(p, 0, y-26, p.w, y+26, 0, 31, P['rail'], inset=4, cap=P['oxide'])
            else:
                s.rect(p, 0, 0, p.w, p.h, 0, P['hull2'] if i in (0, 6) else P['graphite'])
        loft(s, collar, shoulder)
        r, w, d = arm_size(kz)
        for side in (-1, 1):
            s.sprite(er * r + et * side * w * .66 + (0, 0, kz), et * side, RED, 30., 2)
    # Arm number and yard name on the crest below the shoulder.
    if not BLOCK:
        r, w, d = arm_size(15000.)
        legend(s, er * (r + d * .5) + (0, 0, 15000.), -et, ZEN, 2600., 2600., 3 + index, lift=40.)
        r, w, d = arm_size(19500.)
        legend(s, er * (r + d * .5) + (0, 0, 19500.), -et, ZEN, 2420., 1100., 0, lift=40.)
        # Raking lights from the two shoulders illuminate the registry
        # and pick out the plate relief along the narrowing end of the way.
        for z in (13600, 16200, 19000, 22400, 31000, 38600, 49700, 55700, 62000):
            r, w, d = arm_size(z)
            for side in (-1, 1):
                p = er*(r+d*.5) + et*(side*w*.206) + NAD*z
                head = p + er*min(340., w*.09) - et*(side*125.)
                s.stick(p-er*22, head, 68., P['rail'])
                s.stick(head-et*128., head+et*128., 72., P['dark'])
                s.lamp(head-er*60, -side*et-er*.42, COOL, 3.2, min(w*.83, 2950.))
                s.sprite(head+er*38, er, ICE, 16., 3)
    tip = rings[-1].mean(axis=0)
    s.sprite(tip + (0, 0, 60), NAD, RED, 42., 2)
    return s


def ties():
    """Triangle of tie beams bracing the three elbows."""
    s = Soup('Ties', 109)
    kz = KNUCKLES[1]
    kr = arm_size(kz)[0] - 600.
    section = ((-1, -.5), (0, -1), (1, -.5), (1, .5), (0, 1), (-1, .5))
    for i in range(3):
        a = radial(ARMS[i]) * kr + (0, 0, kz)
        b = radial(ARMS[(i + 1) % 3]) * kr + (0, 0, kz)
        d = unit(b - a)
        out = unit(np.cross(NAD, d))
        if out @ (a + b) < 0:
            out = -out
        ts = np.linspace(0, 1, 41)
        rings = []
        for t in ts:
            k = 1. + .7 * (abs(t - .5) * 2) ** 2.4
            c = a + (b - a) * t
            rings.append([c + out * x * 380. * k + NAD * y * 620. * k for x, y in section])

        def dress(p, i, j):
            armour(s, P['pale'] if j in (0, 1, 3, 4) else P['hull'])(p)
            if j in (2, 5) and not BLOCK and i % 2 == 0:
                s.rect(p, p.w * .44, p.h * .1, p.w * .56, p.h * .9, 18., CYAN if j == 2 else STRIP)
        loft(s, np.array(rings), dress)
        # Traffic node at mid span.
        mid = (a + b) * .5
        node = np.array([[mid + d * z + out * x * k + NAD * y * k for x, y in ((-760, -900), (760, -900), (760, 900), (-760, 900))]
                         for z, k in ((-1500, .62), (-1100, 1.), (1100, 1.), (1500, .62))])
        loft(s, node, lambda p, i, j: armour(s, P['hull2'] if i == 1 else P['pale'])(p))
        if not BLOCK:
            # Observation decks on the face visible along the launch axis.
            f = Frame(mid + ZEN*900, d, np.cross(ZEN, d))
            s.slab(f, -1050, -235, 1050, 235, 0, 145, P['graphite'], inset=70)
            s.rect(f, -950, -96, 950, 96, 148, P['glass_cool'])
            for side in (-1, 1):
                y = side*133
                s.rect(f, -920, y-12, 920, y+12, 149, CYAN)
                for off in np.arange(2250, 11100, 1520):
                    u = side*off
                    p = f.at(u, 0, -180.)
                    s.stick(p+NAD*290, p, 60., P['rail'])
                    s.stick(p-d*180, p+d*180, 59., P['hull2'])
                    s.sprite(p+ZEN*35, ZEN, AMBER, 22., 3)
                    s.lamp(p+NAD*44, NAD+d*side, WARM, 2.4, 1380.)
        for sign in (-1, 1):
            s.sprite(mid + out * sign * 800, out * sign, WHITE, 24., 1)
        for t in ts[4:-4:4]:
            s.sprite(a + (b - a) * t + out * 420, out, ICE, 12., 0)
    return s


# ---------------------------------------------------------------- crown
def crown_ring(z, k, cut=14.5):
    """Truncated triangle: the short sides take the arm roots."""
    out = []
    for phi in ARMS:
        for dphi in (-cut, cut):
            a = phi + math.radians(dphi)
            out.append((CROWN_R * k * math.cos(a), CROWN_R * k * math.sin(a), z))
    return np.array(out)


def spire(s, base, height, w, d, yaw, rng):
    """City tower standing to zenith: tapered slab, two glazed faces."""
    ux = np.array([math.cos(yaw), math.sin(yaw), 0.])
    uy = np.array([-math.sin(yaw), math.cos(yaw), 0.])
    taper = rng.uniform(.62, .96)
    knee = rng.uniform(.5, .85)
    rings = []
    for t, k in ((-(d * .5 + 30.), 1.), (height * knee, 1.), (height, taper)):
        c = base + ZEN * t
        rings.append([c + ux * a * w * k + uy * b * d * k for a, b in ((-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5))])
    rings = np.array(rings)
    glass = P['glass'] if rng.random() < .6 else P['glass_cool']
    tone = shade(P['hull'] if rng.random() < .7 else P['pale'], rng.uniform(.85, 1.1))
    loft(s, rings, lambda p, i, j: s.rect(p, 0, 0, p.w, p.h, 0, glass if j % 2 == 0 and i < 2 else tone))
    cap(s, rings[-1], P['hull2'], ZEN)
    if height > 490:
        # Set-back mechanical floors, cooling stacks and an obstruction light.
        top = Frame(base + ZEN * height, ux, -uy)
        a, b = .36 * w * taper, .34 * d * taper
        s.slab(top, -a, -b, a, b, 0, 38, P['graphite'], inset=6)
        s.slab(top, -.87*a, -.82*b, .39*a, .82*b, 38, 63, P['hull'], inset=5)
        s.rect(top, -.75*a, -.14*b, .28*a, .14*b, 64, STRIP if height > 740 else P['rail'])
        if height > 830:
            p = top.at(a*.67, 0, 38)
            s.tube(p, p + ZEN*154, 9, P['steel'], seg=6, r1=2)
            s.sprite(p + ZEN*156, ZEN, RED, 8, 2)
    if height > 1100:
        s.sprite(base + ZEN * (height + 20), ZEN, RED, 9., 2)


def crown():
    s = Soup('Crown', 7)
    rng = s.rng
    prof = [(-8400., .40), (-6700., .70), (-5700., .70), (-3700., 1.), (-3050., 1.), (-2950., .95), (-1950., .95),
            (-1850., 1.), (-900., 1.), (0., .93), (CEILING, .84)]
    rings = np.array([crown_ring(z, k) for z, k in prof])
    roof = armour(s, P['hull2'], 24.)
    wall = armour(s, P['hull'], 28.)
    white = armour(s, P['pale'], 19.)
    lip = flat(s, P['hull2'])
    field = armour(s, P['graphite'], 7.)

    def band(p):
        if BLOCK:
            s.rect(p, 0, 0, p.w, p.h, 0, P['glass'])
            return
        glazing(s, p, p.w, p.h, warm=True, mullion=110.)

    def district(p, rows, tall):
        """Ordered streets of towers. The skyline rises to mid block."""
        yaw = math.atan2(p.u[1], p.u[0])
        for r in range(rows):
            b = (r + .5) / rows * p.h
            a = rng.uniform(60., 240.)
            while a < p.w - 420.:
                w = rng.uniform(170., 520.)
                if rng.random() < .84:
                    rise = math.sin(math.pi * min(1., (a + w * .5) / p.w)) ** 1.4
                    height = (180. + 820. * rise * rng.uniform(.35, 1.)) * tall
                    if rng.random() < .07:
                        height *= 2.1
                    spire(s, p.at(a + w * .5, b, 0), height, w, rng.uniform(150., 250.), yaw, rng)
                a += w + rng.uniform(50., 220.)

    def slope(p, i, j):
        """Roof slopes carry a canyon at mid height and the city. The long
        lower slopes keep a clear field in the middle for the yard name."""
        if BLOCK:
            roof(p)
            return
        wide = j % 2 == 1
        parts = [(0., 1.)]
        if wide and i == 2:
            # Two name fields flank the radiator root.
            parts = [(0., .11), (.89, 1.)]
            field(p.sub(.11, 0, .44, 1))
            roof(p.sub(.44, 0, .56, 1))
            field(p.sub(.56, 0, .89, 1))
        for u0, u1 in parts:
            q = p.sub(u0, 0, u1, 1)
            g = q.turned()
            roof(g.sub(0, 0, .44, 1))
            canyon(s, g, .44, .52, 150., rng, glow=.7, light=CYAN)
            roof(g.sub(.52, 0, 1, 1))
            for t0, t1 in ((.04, .40), (.56, .96)):
                district(q.sub(0, t0, 1, t1), 3 if wide else 2, 1.3 if i == 0 else 1.)

    def face(p, i, j):
        if i in (0, 2):
            slope(p, i, j)
        elif i in (1, 5):
            band(p)
        elif i in (4, 6):
            lip(p)
        elif i in (8, 9):
            white(p)
            if not BLOCK and i == 8 and j % 2 == 1:
                s.rect(p, p.w * .02, p.h * .46, p.w * .98, p.h * .54, 28., STRIP)
        else:
            wall(p)
    loft(s, rings, face)
    def underside(p, i, j):
        if j % 2:
            soffit(s, p, True)
            return
        # Stop the radial members at the headers of the existing wells.
        # The short edges run from the 11.79 km rim to the 2.81 km hub.
        soffit(s, p.sub(0, 0, 1, .361), False)
        soffit(s, p.sub(0, .51, 1, 1), False)
        for x in (0., .91):
            wall(p.sub(x, .361, x+.09, .51))
        mouth(s, p.sub(.09, .361, .91, .51), 420., rng, lip=110.)

    for z, ks, coat, out in ((-8400., [.40, .2], P['hull2'], ZEN), (CEILING, [.84, .20], P['hull'], NAD)):
        rs = np.array([crown_ring(z, k) for k in ks])
        if z == CEILING and not BLOCK:
            loft(s, rs, underside, outward=out)
        else:
            loft(s, rs, lambda p, i, j: armour(s, coat)(p), outward=out)
        cap(s, rs[-1], coat, out)
    if BLOCK:
        return s
    # Yard name on the three long roof slopes and walls.
    apothem = CROWN_R * math.cos(math.radians(60 - 14.5))
    for phi in GAPS:
        er, et = radial(phi), tangent(phi)
        up = unit(-er * (apothem * .30) + ZEN * 2000.)
        # Read from outside with zenith up: the yard's name, then its call.
        across = 2 * CROWN_R * .85 * math.sin(math.radians(60 - 14.5))
        legend(s, er * apothem * .85 + et * across * .225 + ZEN * 4700., -et, up, 4840., 2200., 0, lift=18.)
        legend(s, er * apothem * .85 - et * across * .225 + ZEN * 4700., -et, up, 5060., 1150., 12, lift=18.)
        legend(s, er * apothem + ZEN * 1375., -et, ZEN, 6600., 700., 1, lift=40.)
        for a in np.linspace(-2600, 2600, 5):
            o = er * (apothem * .7 + 300) + et * a + ZEN * 5650.
            s.lamp(o, unit(er * .8 + NAD * .5), COOL, 2.2, 3200.)
    # Ceiling floods.
    for phi in ARMS:
        er, et = radial(phi), tangent(phi)
        for a in (-2600., 2600.):
            o = er * 6200. + et * a + NAD * (CEILING + 260.)
            s.lamp(o, ZEN, COOL, 2., 3400.)
            s.sprite(o, NAD, WHITE, 18., 3)
    return s


# ----------------------------------------------------------------- rail
def rail():
    s = Soup('Rail', 13)
    ts = np.concatenate([np.linspace(0, .94, 84), np.linspace(.94, 1., 10)[1:]])
    for sx in (-1, 1):
        rings = []
        for t in ts:
            z = 1200. + (RAIL_Z - 1200.) * t
            w = float(np.interp(t, [0, .5, .94, 1], [320., 250., 110., 6.]))
            h = float(np.interp(t, [0, .5, .94, 1], [560., 430., 170., 8.]))
            x = sx * float(np.interp(t, [0, .2, 1], [600., 560., 300.]))
            prof = [(-w, -.55 * h), (0, -h), (w, -.55 * h), (w, .55 * h), (0, h), (-w, .55 * h)]
            rings.append([(x + a, b, z) for a, b in prof])
        inner = 2 if sx < 0 else 5

        def dress(p, i, j, inner=inner):
            armour(s, P['pale'] if j in (0, 1, 3, 4) else P['hull2'])(p)
            if j == inner and not BLOCK and p.w > 120 and (ts[i] < .36 or i % 3 == 0):
                s.rect(p, p.w * .40, 0, p.w * .60, p.h, 16., CYAN)
        loft(s, np.array(rings), dress)
    # Breech drum under the crown, then accelerator yokes down the rail.
    m = 16

    def ring(r, z):
        return [(r * math.cos((i + .5) * 2 * math.pi / m), r * math.sin((i + .5) * 2 * math.pi / m), z) for i in range(m)]
    drum = np.array([ring(3100, CEILING), ring(3100, 1700), ring(2950, 1800), ring(2950, 2300), ring(3100, 2400),
                     ring(3100, 2900), ring(2200, 3900), ring(1500, 4500), ring(1500, 4900)])
    tone = [P['hull2'], P['graphite'], P['gap'], P['graphite'], P['pale'], P['hull'], P['hull2'], P['pale']]
    def bearing(p, i, j):
        if i == 2 and not BLOCK:
            coupling(s, p, CYAN)
        else:
            armour(s, tone[i])(p)
            if i in (0, 5) and not BLOCK:
                spar(s, p, p.w*.23, p.w*.77, 156, P['hull2'] if i else P['dark'], 0, p.h, 115)
                s.slab(p, p.w*.46, 85, p.w*.54, p.h-85, 151, 174, P['rail'], inset=7)
    loft(s, drum, bearing)
    cap(s, drum[-1], P['graphite'], NAD)
    zs = list(np.arange(6800., 31000., 2600.)) + list(np.arange(34000., 75000., 5600.))
    for k, z in enumerate(zs):
        t = (z - 1200.) / (RAIL_Z - 1200.)
        ro = float(np.interp(t, [0, .4, 1], [1800., 1540., 760.]))
        ri = ro * .72
        dz = ro * .17
        outer = np.array([ring(ro * .93, z - dz), ring(ro, z - dz * .5), ring(ro, z + dz * .5), ring(ro * .93, z + dz)])
        loft(s, outer, lambda p, i, j: armour(s, P['hull'] if i == 1 else P['pale'])(p))
        lit = CYAN if k % 2 == 0 or z < 31000 else P['graphite']
        for za, zb, coat in ((z - dz, z - dz * .3, P['graphite']), (z - dz * .3, z + dz * .3, lit), (z + dz * .3, z + dz, P['graphite'])):
            a, b = np.array(ring(ri, za)), np.array(ring(ri, zb))
            s.add(np.stack([a, b, np.roll(b, -1, 0), np.roll(a, -1, 0)], axis=1), coat)
        for z1, sign in ((z - dz, -1), (z + dz, 1)):
            a, b = np.array(ring(ro * .93, z1)), np.array(ring(ri, z1))
            q = np.stack([a, np.roll(a, -1, 0), np.roll(b, -1, 0), b], axis=1)
            if sign < 0:
                q = q[:, ::-1]
            s.add(q, P['hull2'])
            if not BLOCK:
                # Break the plain end of each yoke into insulated coils
                # with latches at the corners and running lights at the seam.
                for i, edge in enumerate(a):
                    nxt = a[(i+1) % m]
                    u = unit(nxt-edge)*sign
                    out = unit((edge+nxt)*.5 - NAD*z)
                    f = Frame((edge+nxt)*.5 - out*ro*.092, u, -out)
                    s.slab(f, -.142*ro, -.065*ro, .142*ro, .065*ro, 0, 37, P['dark'], inset=12)
                    s.rect(f, -.098*ro, -13, .098*ro, 13, 39, CYAN if i % 4 == 0 else P['rail'])
                    if i % 4 == 0:
                        s.sprite(f.at(0, 0, 44), f.n, ICE, 19, 0)
        # Struts from the yoke to both rails.
        for sx in (-1, 1):
            x = sx * float(np.interp(t, [0, .2, 1], [600., 560., 300.]))
            s.stick((x + sx * 200, 0, z), (sx * ri, 0, z), ro * .09, P['hull2'])
        for ang in range(0, 360, 90):
            d = np.array([math.cos(math.radians(ang + 45)), math.sin(math.radians(ang + 45)), 0.])
            s.sprite(d * ro * 1.02 + (0, 0, z), d, ICE, 14., 0)
    s.sprite((0, 0, RAIL_Z + 80), NAD, WHITE, 48., 1)
    return s


# ---------------------------------------------------------------- crown top
def sail():
    """Command sail: twin slabs with the flag bridges slung between them."""
    s = Soup('Sail', 17)
    rng = s.rng
    top = -8400.
    span = 20000.

    def chord_at(t):
        return float(np.interp(t, [0, .2, .85, 1], [4300., 3300., 1300., 40.]))
    for sy in (-1, 1):
        rings = []
        for t in np.linspace(0, 1, 44):
            z = top - span * t
            chord = chord_at(t)
            thick = float(np.interp(t, [0, .2, .85, 1], [820., 640., 260., 16.]))
            y0 = sy * (520. + 120. * (1 - t))
            prof = [(-chord, 0), (-chord * .6, thick), (chord * .7, thick), (chord, 0), (chord * .7, -thick * .35),
                    (-chord * .6, -thick * .35)]
            rings.append([(a, y0 + sy * (b + thick * .35), z) for a, b in prof])

        def dress(p, i, j):
            if j == 1 and not BLOCK and p.w > 900 and i % 4 != 3:
                # Outer flank: armour either side of a tall glazed strip.
                armour(s, P['hull'])(p.sub(0, 0, .34, 1))
                g = p.sub(.34, 0, .52, 1).turned()
                glazing(s, g, g.w, g.h, warm=False, mullion=40.)
                armour(s, P['hull'])(p.sub(.52, 0, 1, 1))
                return
                armour(s, P['pale'] if j in (0, 2, 3, 5) else P['hull'])(p)
            if j == 4 and not BLOCK and p.w > 600 and i % 2 == 0:
                s.rect(p, p.w * .47, p.h * .05, p.w * .53, p.h * .95, 20., CYAN)
        loft(s, np.array(rings), dress)
        s.sprite((0, sy * 560, top - span - 60), ZEN, RED, 36., 2)
    # Bridges between the slabs: glazed decks, widest at the flag bridge.
    for k, t in enumerate((.10, .19, .28, .40, .52, .66)):
        z = top - span * t
        chord = chord_at(t) * (.55 if k != 2 else .82)
        hh = 150. if k != 2 else 330.
        mn, mx = (-chord, -640., z - hh), (chord, 640., z + hh)
        for face in ('+x', '-x'):
            f, w, h = face_frame(mn, mx, face)
            if BLOCK:
                s.rect(f, 0, 0, w, h, 0, P['glass_cool'])
            else:
                glazing(s, f, w, h, warm=False, mullion=30.)
        s.box(mn, mx, P['hull2'], skip='+x-x+y-y')
    # Base drum with the operations ring.
    m = 16
    rings = []
    for z, r in ((top, 5600.), (top - 900, 5600.), (top - 1000, 5250.), (top - 1700, 5250.), (top - 1800, 5600.),
                 (top - 2300, 5600.), (top - 3100, 3900.), (top - 3500, 3900.)):
        rings.append([(r * math.cos((i + .5) * 2 * math.pi / m), r * .78 * math.sin((i + .5) * 2 * math.pi / m), z) for i in range(m)])
    rings = np.array(rings)

    def drum(p, i, j):
        if i == 2:
            if BLOCK:
                s.rect(p, 0, 0, p.w, p.h, 0, P['glass_cool'])
            else:
                glazing(s, p, p.w, p.h, warm=False, mullion=60.)
        elif i in (1, 3):
            s.rect(p, 0, 0, p.w, p.h, 0, P['hull2'])
        else:
            armour(s, P['pale'] if i in (0, 4) else P['hull'])(p)
    loft(s, rings, drum)
    cap(s, rings[-1], P['hull2'], ZEN)
    if not BLOCK:
        for i in range(m):
            a = (i + .5) * 2 * math.pi / m
            d = np.array([math.cos(a), .78 * math.sin(a), 0.])
            s.sprite(d * 5650. + (0, 0, top - 2050), unit(d), ICE, 13., 0)
        # Sensor masts on the drum shoulder.
        for a in (30, 150, 210, 330):
            d = np.array([math.cos(math.radians(a)), .78 * math.sin(math.radians(a)), 0.]) * 4600.
            hgt = rng.uniform(2200., 4200.)
            s.tube(d + (0, 0, top - 2800), d + (0, 0, top - 2800 - hgt), 46., P['pale'], seg=6, r1=6.)
            s.sprite(d + (0, 0, top - 2820 - hgt), ZEN, RED, 14., 2)
    return s


def vanes():
    """Radiator blades swept back from the crown rim between the arms."""
    s = Soup('Vanes', 19)
    cols = 14
    ts = np.linspace(0, 1, cols + 1)
    # Plan in (radius, z): root on the rim, swept to zenith.
    lead = [(10200. + 19400. * t, -4200. - 15000. * t ** 1.15) for t in ts]
    trail = [(10200. + 7600. * min(1., t / .53), -7900. - 2600. * t) if t < .53 else
             (17800. + 11800. * (t - .53) / .47, -9278. - 10322. * ((t - .53) / .47) ** .9) for t in ts]
    for phi in GAPS:
        er, et = radial(phi), tangent(phi)

        def pt(r, a, z):
            return er * r + et * a + np.array([0, 0, z])
        for c in range(cols):
            # Heat fades from the root manifold to the tip.
            heat = (1 - c / cols) ** 1.6
            coat = np.array([.1 + .9 * heat, .024, .028, 2.], 'f')
            for sgn in (-1, 1):
                q = np.array([pt(lead[c][0], sgn * 40., lead[c][1]), pt(lead[c + 1][0], sgn * 40., lead[c + 1][1]),
                              pt(trail[c + 1][0], sgn * 40., trail[c + 1][1]), pt(trail[c][0], sgn * 40., trail[c][1])])
                if np.cross(q[1] - q[0], q[3] - q[0]) @ (et * sgn) < 0:
                    q = q[::-1]
                s.add(q[None], coat)
            s.stick(pt(lead[c][0], 0, lead[c][1]), pt(trail[c][0], 0, trail[c][1]), 130., P['hull2'], h=150.)
        # Armoured leading and trailing spars.
        for line, w in ((lead, 230.), (trail, 150.)):
            rings = np.array([[pt(r, a, z + b) for a, b in ((-w, -w * 1.5), (w, -w * 1.5), (w, w * 1.5), (-w, w * 1.5))]
                              for r, z in line])
            loft(s, rings, lambda p, i, j: armour(s, P['pale'])(p))
        # Root manifold.
        box = np.array([[pt(r, a, z) for a, z in ((-520, z0), (520, z0), (520, z1), (-520, z1))]
                        for r, (z0, z1) in ((9300., (-8300., -3900.)), (10500., (-8300., -3900.)), (11500., (-7600., -4500.)))])
        loft(s, box, lambda p, i, j: armour(s, P['hull2'])(p))
        cap(s, box[-1], P['hull2'], er)
        s.sprite(pt(29600., 0, -19500.), ZEN, RED, 30., 2)
        for t in (.3, .6):
            r, z = lead[int(cols * t)]
            s.sprite(pt(r, 0, z - 260), ZEN, WHITE, 14., 0)
    return s


def pylons():
    """Mooring needles on the long sides of the crown."""
    s = Soup('Pylons', 113)
    for phi in GAPS:
        for side in (-1, 1):
            a = phi + side * math.radians(25)
            er, et = radial(a), tangent(a)
            base = er * 10800.
            rings = []
            for t in np.linspace(0, 1, 20):
                z = CEILING - 200. + 11400. * t
                w = float(np.interp(t, [0, .08, .7, 1], [900., 520., 300., 12.]))
                rings.append([base + et * x + er * y + (0, 0, z) for x, y in ((-w, 0), (0, -w * 1.5), (w, 0), (0, w * 1.5))])

            def dress(p, i, j):
                armour(s, P['pale'] if j < 2 else P['hull'])(p)
                if not BLOCK and j == 0 and 2 < i < 14 and i % 2 == 0:
                    s.rect(p, p.w * .3, p.h * .2, p.w * .7, p.h * .8, 14., FIELD if i % 4 == 0 else STRIP)
            loft(s, np.array(rings), dress)
            s.sprite(base + (0, 0, CEILING + 11300.), NAD, RED, 26., 2)
    return s


# ---------------------------------------------------------------- hulls
HULL_PROF = [(-.40, 1.), (.40, 1.), (.86, .55), (1., .12), (1., -.25), (.62, -.80), (.30, -1.), (-.30, -1.),
             (-.62, -.80), (-1., -.25), (-1., .12), (-.86, .55)]
HULLS = [dict(name='HullA', seed=51, arm=1, r=9700., z=(13000., 34000.), beam=4200., depth=2300., done=.58, paint='hull'),
         dict(name='HullB', seed=53, arm=2, r=9700., z=(15000., 33000.), beam=3700., depth=2000., done=.22, paint='hull2'),
         dict(name='HullC', seed=55, arm=0, r=9500., z=(19000., 41000.), beam=4000., depth=2200., done=1.05, paint='pale')]


def hull_form(t):
    kb = float(np.interp(t, [0, .05, .55, .84, 1], [.58, .93, 1., .46, .03]))
    kd = float(np.interp(t, [0, .05, .55, .84, 1], [.76, 1., 1., .42, .04]))
    return kb, kd


def hull(spec):
    """Capital hull in an arm's cradle. Bow to nadir, keel to the arm.
    Plating advances from the bow; astern the frames stand open."""
    s = Soup(spec['name'], spec['seed'])
    rng = s.rng
    phi = ARMS[spec['arm']]
    er, et = radial(phi), tangent(phi)
    z0, z1 = spec['z']
    r, beam, depth, done = spec['r'], spec['beam'], spec['depth'], spec['done']
    n, m = 60, len(HULL_PROF)
    ts = np.linspace(0, 1, n + 1)
    rings = []
    for t in ts:
        kb, kd = hull_form(t)
        rings.append([er * (r + y * depth * .5 * kd) + et * (a * beam * .5 * kb) + (0, 0, z0 + (z1 - z0) * t)
                      for a, y in HULL_PROF])
    rings = np.array(rings)
    paint = P[spec['paint']]
    finished = done >= 1.
    front = 1. - done
    lots = [paint, P['primer'], P['steel'], P['pale']]

    def dress(p, i, j):
        t = (ts[i] + ts[i + 1]) * .5
        cover = 1. if finished else float(np.clip((t - front) / .2 + .5, 0, 1))
        if rng.random() > cover:
            return
        if finished:
            belt = j in (3, 9)
            armour(s, P['graphite'] if belt else paint, 0. if belt else 10.)(p)
            if belt and i % 3 == 0 and not BLOCK and p.w > 200:
                g = p.sub(.3, .05, .7, .95).turned()
                glazing(s, g, g.w, g.h, warm=True, mullion=40.)
        else:
            odds = [.5, .3, .14, .06] if cover < 1 else [.82, .1, .04, .04]
            armour(s, lots[int(rng.choice(4, p=odds))])(p)
        c = p.c
        s.add(np.array([c[0], c[3], c[2], c[1]])[None], P['graphite'])
    loft(s, rings, dress)
    cap(s, rings[0], P['graphite'], ZEN)
    if BLOCK:
        return s
    nxt = (np.arange(m) + 1) % m
    # Stepped shoulders and sunken observation strips break up the taper
    # ahead of the shipyard frames. A bare keel keeps its open bow section.
    for side in (-1, 1):
        for i in range(35 if finished else int(max(.58, front+.13)*n), 56, 3):
            z = z0 + ts[i]*(z1-z0)
            kb, kd = hull_form(ts[i])
            base = er*r + et*(side*beam*.48*kb) + NAD*z
            width = beam*.055*kb
            t = (z1-z0)*.021
            f = Frame(base, NAD, er*side)
            s.slab(f, -t, -width, t, width, -width, width*.51, P['graphite'], inset=width*.25, bottom=True)
            s.slab(f, -t, -width*.67, t*.6, width*.67, width*.48, width*.76, paint, inset=width*.12)
            s.rect(f, -t*.8, -width*.22, t*.34, width*.22, width*.77, P['glass_cool'])
            s.rect(f, t*.67, -width*.44, t*.76, width*.44, width*.54, CYAN if finished else STRIP)
            s.sprite(f.at(t*.7, 0, width*.68), f.n, ICE, 8, 0)
    if not finished:
        # Frames, stringers and the centre girder show where plating stops.
        last = int(np.searchsorted(ts, min(1., front + .14)))
        for i in range(0, last + 1):
            s.stick(rings[i], rings[i][nxt], 70., P['steel'])
        # Longitudinal pipe racks, gas bottles and temporary work platforms
        # thread through the empty frames below the missing armour.
        centres = er*r + np.outer(rings[:, 0, 2], NAD)
        for j in (2, 4, 6, 8, 10):
            run = ((rings[:, j] + rings[:, nxt[j]])*.5 - centres)
            outward = unit(run)
            lateral = unit(np.cross(NAD, outward))
            for dx, tone in ((-72., 'steel'), (0., 'oxide'), (72., 'hull2')):
                p = centres + run - outward*94. + lateral*dx
                s.tube(p[:last], p[1:last+1], 29., P[tone], seg=7, caps=False)
            for i in range(2+j % 3, last-1, 4):
                p = centres[i] + run[i] - outward[i]*110
                f = Frame(p, lateral[i], NAD)
                s.slab(f, -245, -90, 245, 90, -140, 50, P['dark'], inset=24, bottom=True)
                s.slab(f, -199, -74, 199, 74, 50, 82, P['primer'], inset=12)
                s.rect(f, -130, -17, 130, 17, 84, WORK)
                for side in (-1, 1):
                    x = side*171
                    s.capsule(f.at(x, 105, -40), f.at(x, 360, -40), 49., P['pale'], seg=8, rings=2)
                s.sprite(f.at(0, 0, 100), outward[i], WHITE, 12., 3)
        for j in range(m):
            s.stick(rings[:last, j], rings[1:last + 1, j], 46., P['rail'])
        s.tube(er * r + (0, 0, z0), er * r + (0, 0, z0 + (z1 - z0) * min(1., front + .2)), depth * .09, P['hull2'], seg=8)
        for level in (-.4, .15):
            kb, kd = hull_form(.3)
            a = z0 + (z1 - z0) * .02
            b = z0 + (z1 - z0) * min(.95, front + .08)
            hw = beam * .5 * kb * .8
            q = [er * (r + level * depth * .5) + et * x + (0, 0, z) for x, z in ((-hw, a), (hw, a), (hw, b), (-hw, b))]
            s.add(np.array(q)[None], P['dark'])
            s.add(np.array(q[::-1])[None], P['dark'])
            for z in np.arange(a + 600, b, 1500.):
                o = er * (r + level * depth * .5 - 160.) + (0, 0, z)
                s.lamp(o, er, COOL, 1.6, 1500.)
                s.sprite(o, -er, WHITE, 9., 3)
        # Welding arcs along the plating front.
        for _ in range(70):
            t = float(np.clip(front + rng.uniform(-.12, .1), 0, 1))
            i = int(t * n)
            j = int(rng.integers(0, m))
            s.sprite(rings[i, j], unit(rings[i, j] - (er * r + (0, 0, rings[i, j][2]))), (.75, .88, 1.), 7., 1)
    else:
        # Citadel ridge on the deck side, and running lights.
        ridge = []
        for t, k in ((.16, .5), (.2, 1.), (.5, 1.), (.62, .35)):
            kb, kd = hull_form(t)
            z = z0 + (z1 - z0) * t
            y0 = r - depth * .5 * kd
            w, hgt = beam * .16 * k, depth * .34 * k
            ridge.append([er * (y0 - y) + et * a + (0, 0, z) for a, y in ((-w, -40), (w, -40), (w * .7, hgt), (-w * .7, hgt))])
        ridge = np.array(ridge)

        def top(p, i, j):
            if j in (1, 3) and i == 1:
                g = p.sub(.2, 0, .75, 1).turned()
                armour(s, P['hull'])(p.sub(0, 0, .2, 1))
                glazing(s, g, g.w, g.h, warm=True, mullion=40.)
                armour(s, P['hull'])(p.sub(.75, 0, 1, 1))
            else:
                armour(s, P['hull'] if j != 2 else P['hull2'])(p)
        loft(s, ridge, top)
        cap(s, ridge[0], P['hull2'], ZEN)
        cap(s, ridge[-1], P['hull2'], NAD)
        for t in np.linspace(.08, .9, 12):
            kb, kd = hull_form(t)
            z = z0 + (z1 - z0) * t
            for side, colour in ((-1, RED), (1, GREEN)):
                s.sprite(er * r + et * side * beam * .5 * kb * 1.02 + (0, 0, z), et * side, colour, 10., 0)
    # In the view down the ways the stern fills much of the sky. Each bell
    # has a dark throat, segmented heat shield, cooling lines and a solid lip.
    kb, kd = hull_form(0.)
    rr = depth * .2
    for a, y in ((0, 0), (-.5, .35), (.5, .35), (-.5, -.35), (.5, -.35)):
        o = er * (r + y * depth * kd) + et * (a * beam * kb) + (0, 0, z0 + 20)
        radius = rr * (.95 if a == 0 else .72)
        def cone(start, end, r0, r1, tone, inner=False):
            s.tube(o + ZEN*rr*start, o + ZEN*rr*end, r0*radius, tone, seg=32, r1=r1*radius,
                   caps=False, inside=inner)
        cone(-.3, .46, .96, .72, P['dark'])
        cone(.46, 1.56, .72, .98, P['rail'])
        cone(.38, 1.56, .29, .89, P['graphite'], True)
        for t, size, tone in [(.05, .96, P['hull']), (.38, .82, P['orange']), (.72, .84, P['dark']),
                              (1.13, .94, P['dark']), (1.48, 1.015, P['steel'])]:
            cone(t, t+.1, size, size, tone)
        cone(1.58, 1.62, 1.015, .88, P['hull2'])
        cone(1.54, 1.62, .88, .88, P['dark'], True)
        cone(.68, .75, .425, .462, CYAN if finished else P['rail'], True)
        # The bells are cold. Inspection lamps on the lip graze the
        # refractory lining; inner rings remain visible against the throat.
        for t in (1.02, 1.30, 1.49):
            ri = .29 + (t-.38)*.60/1.18
            cone(t, t+.04, ri-.027, ri-.009, P['hull2'], True)
        s.tube(o, o + ZEN*rr*.42, radius*.34, P['gap'], seg=32)
        s.tube(o + ZEN*rr*.42, o + ZEN*rr*.78, radius*.16, P['steel'], seg=16, r1=radius*.05)
        angles = np.arange(16) * math.pi / 8
        rays = np.outer(np.cos(angles), et) + np.outer(np.sin(angles), er)
        s.stick(o + ZEN*rr*.18 + rays*radius*.93, o + ZEN*rr*.77 + rays*radius*.84, rr*.053, P['hull2'])
        s.stick(o + ZEN*rr*.78 + rays*radius*.84, o + ZEN*rr*1.49 + rays*radius, rr*.045, P['steel'])
        for ray in rays[::4]:
            lens = o + ZEN*rr*.17 + ray*radius
            s.sprite(lens, ZEN, ICE if finished else AMBER, 8., 0)
            s.lamp(lens, ray, COOL if finished else WARM, 1.1, 740.)
            tip = o + ZEN*rr*1.65 + ray*radius*.96
            s.stick(tip-ray*radius*.07, tip+ray*radius*.09, 23., P['orange'])
            s.sprite(tip+ZEN*16., ZEN, WHITE if finished else AMBER, 12., 0)
            s.lamp(tip-ray*radius*.21, -ray+NAD*.3, COOL, 1.6, 880.)
    return s


def cradles():
    """Clamp arms from each building way to its hull, and the gantry hoops
    that work the open frames."""
    s = Soup('Cradles', 61)
    for spec in HULLS:
        phi = ARMS[spec['arm']]
        er, et = radial(phi), tangent(phi)
        z0, z1 = spec['z']
        r, beam, depth, done = spec['r'], spec['beam'], spec['depth'], spec['done']
        for t in (.12, .28, .44, .60):
            z = z0 + (z1 - z0) * t
            kb, kd = hull_form(t)
            ra, wa, da = arm_size(z)
            top = ra - da * .5 + 60.
            foot = r + depth * .5 * kd - 30.
            for side in (-1, 1):
                a = side * beam * .5 * kb * .62
                p0 = er * top + et * a * 1.5 + (0, 0, z - 500.)
                p1 = er * foot + et * a + (0, 0, z)
                rings = []
                for u, k in ((0., 1.5), (.12, 1.), (.88, .8), (1., 1.25)):
                    c = p0 + (p1 - p0) * u
                    w = 170. * k
                    rings.append([c + et * x * w + NAD * y * w for x, y in ((-1, -1.4), (1, -1.4), (1, 1.4), (-1, 1.4))])
                loft(s, np.array(rings), lambda p, i, j: armour(s, P['orange'] if i == 1 else P['hull2'])(p))
                # Pad on the hull and a diagonal brace forward.
                pad = Frame(p1 - et * 330. - NAD * 420. + er * 30., et, NAD)
                s.slab(pad, 0, 0, 660., 840., 0, 70., P['hull2'], inset=30.)
                s.stick(p0 + (0, 0, 2400.), p0 + (p1 - p0) * .62, 120., P['hull2'])
                s.sprite(p0 + (p1 - p0) * .5 + et * side * 200, et * side, AMBER, 9., 1)
        if done >= 1. or BLOCK:
            continue
        # Gantry hoops over the open frames.
        front = 1. - done
        for t in np.arange(.06, min(.92, front + .1), .085):
            z = z0 + (z1 - z0) * t
            kb, kd = hull_form(t)
            hw, hd = beam * .5 * kb + 420., depth * .5 * kd + 380.
            pts = [er * (r + y) + et * a + (0, 0, z) for a, y in ((-hw, hd), (hw, hd), (hw, -hd), (-hw, -hd))]
            for k in (1, 2, 3):
                lattice(s, pts[k], pts[(k + 1) % 4], 150, 150, 300, 34, P['orange'] if k == 2 else P['hull2'], up=NAD)
                mid = (pts[k] + pts[(k + 1) % 4]) * .5
                aim = unit(er * r + (0, 0, z) - mid)
                s.lamp(mid + aim * 120., aim, COOL if k != 2 else WARM, 2.2, 2600.)
                s.sprite(mid + aim * 120., aim, WHITE if k != 2 else AMBER, 13., 0)
                # Hoist trucks with a sodium warning strip and a pair of
                # task lights at the two ends of each gantry span.
                axis = unit(pts[(k+1)%4]-pts[k])
                for side in (-1, 1):
                    truck = mid + axis*side*np.linalg.norm(mid-pts[k])*.81
                    f = Frame(truck, axis, unit(np.cross(ZEN, axis)))
                    s.slab(f, -158, -114, 158, 114, -118, 118, P['dark'], inset=22, bottom=True)
                    s.slab(f, -135, -88, 135, 88, 118, 150, P['orange'], inset=12)
                    s.rect(f, -102, -24, 102, 24, 153, WORK)
                    s.sprite(f.at(0,0,162), ZEN, WHITE, 18., 3)
                    s.lamp(f.at(0,0,228), NAD+aim, COOL, 1.55, 1340.)
    return s


# ------------------------------------------------------------- harbour
def service_bay(s, g, role, rng):
    """The other slips have different occupants. All are sealed at the rear."""
    s.slab(g, 26, 0, 394, 164, 1, 14, P['graphite'], inset=9)
    if role == 'cold':
        # Cryogenic tanks in a restraining frame, serviced from above.
        for j in range(4):
            x = 81 + j*84
            s.capsule(g.at(x, 38, 51), g.at(x, 124, 51), 32, P['pale'] if j != 2 else P['oxide'], seg=12, rings=2)
            for y in (42, 116):
                s.tube(g.at(x, y, 51), g.at(x, y+7, 51), 34, P['rail'], seg=12)
        for y in (12, 144):
            s.slab(g, 26, y, 394, y+12, 70, 97, P['hull2'], inset=3, bottom=True)
            s.rect(g, 46, y+5, 374, y+8, 98, CYAN)
        for x in (41, 207, 373):
            s.slab(g, x-8, 0, x+8, 172, 14, 102, P['dark'], inset=4)
    else:
        # Customs sheds, rolling shutters, stacks of freight in transit.
        s.slab(g, 36, 8, 384, 120, 12, 23, P['dark'], inset=4)
        s.rect(g, 48, 96, 372, 112, 24, P['glass'])
        for y in range(20, 92, 12):
            s.slab(g, 50, y, 370, y+9, 23, 30, P['hull2'], inset=2)
        s.slab(g, 26, 119, 394, 149, 10, 124, P['oxide'], inset=7, bottom=True)
        s.rect(g, 52, 126, 368, 132, 125, STRIP)
        deck = Frame(g.at(54, 0, 52), g.n, g.u)
        containers(s, deck, 2, 8, 4, rng=rng, cell=(59, 34, 20))
    for x in (60, 210, 360):
        p = g.at(x, 155, 134)
        s.stick(g.at(x, 165, 12), p, 6, P['rail'])
        s.sprite(p, g.n, WHITE, 3, 3)
        s.lamp(p-g.v*7, -g.v-g.n*.66, COOL if role == 'cold' else WARM, 1.8, 240)


def gallery(s, f, w, h, reserve=None):
    """Hangar gallery: a recessed street of berths with a landing shelf.
    reserve is the u range left empty for the detailed D04 gate assembly."""
    depth = GALLERY_DEPTH
    rng = s.rng
    back = f.moved(0, 0, -depth)
    # Brow, shelf and end walls face into the recess.
    s.slab(Frame(f.at(0, h, -depth), f.u, f.n), 0, 0, w, depth + 56, -18, 0, P['hull2'], bottom=True)
    s.rect(Frame(f.at(0, h, 0), -f.v, -f.n), 0, 0, h, depth, 0, P['hull2'])
    s.rect(Frame(f.at(w, 0, 0), f.v, -f.n), 0, 0, h, depth, 0, P['hull2'])
    # Landing shelf projecting beyond the hull line.
    s.slab(Frame(f.at(0, 0, -depth), f.u, f.n), 0, 0, w, depth + 120, 0, 16, P['hull2'], bottom=True)
    s.rect(Frame(f.at(0, 0, 116), f.u, f.n), 0, 0, w, 4, -.4, P['hazard'])
    nb = int(w // BAY_PITCH)
    off = (w - nb * BAY_PITCH) * .5
    for i in range(nb):
        u0 = off + i * BAY_PITCH
        mid = u0 + BAY_PITCH * .5
        if reserve is not None and reserve[0] < mid < reserve[1]:
            # The detailed gate replaces exactly one complete bay, including
            # its rear wall. A partial overlap leaves a hole or seals the lock.
            assert abs(mid - sum(reserve) / 2) < .001
            continue
        g = back.moved(u0)
        skin(s, g, BAY_PITCH, h, P['hull'], module=42, gap=2., lift=(1., 2.), fittings=.1, rng=rng)
        role = rng.random()
        if role < .36:
            service_bay(s, g, 'cold' if role < .14 else 'freight', rng)
            continue
        d = g.moved(BAY_PITCH * .5 - 50, 0, 2.2)
        # Portal frame, field or doors, and the berth lights above it.
        s.slab(d, -9, 0, 109, 44, 0, 7, P['dark'], inset=1.2)
        state = rng.random()
        if state < .25:
            s.rect(d, 0, 0, 100, 32, 7.2, FIELD)
            s.lamp(d.at(50, 16, 40), -f.v + f.n * .3, COOL, 1.2, 260)
        else:
            s.rect(d, 0, 0, 100, 32, 7.2, P['hull2'])
            s.slab(d, 0, 15.2, 100, 16.8, 7.2, 8.2, P['hazard'])
        s.rect(d, -9, 44.5, 109, 47.5, 7.2, STRIP)
        # Glazed inspection bridges below the brow and umbilical ducts.
        s.slab(g, 67, 80, 353, 123, 0, 18, P['dark'], inset=4)
        s.rect(g, 78, 88, 342, 111, 18.2, P['glass'] if i % 4 else P['glass_cool'])
        s.slab(g, 70, 114, 350, 118, 18, 24, P['pale'])
        x = 56 if i % 2 else 364
        s.slab(g, x-17, 0, x+17, h, 0, 23, P['graphite'], inset=4)
        s.rect(g, x-4, 16, x+4, h-33, 24, STRIP if i % 3 else CYAN)
        for sx in (-14, 114):
            s.sprite(d.at(sx, 20, 10), f.n, RED if state >= .25 else GREEN, 1.6, 0)
        for side in (-1, 1):
            x = 210+side*64
            s.slab(g, x-5, 0, x+5, 64, 0, 40, P['hull2'], inset=4)
            s.rect(g, x-2, 8, x+2, 49, 41, P['strip'])
        s.slab(g, 136, 49, 284, 65, 0, 41, P['hull2'], inset=4, bottom=True)
        s.rect(g, 159, 53, 261, 60, 42, P['hazard'])
        deck = Frame(g.at(0, .3, 0), g.n, g.u)
        zs = np.arange(50, 201, 30)
        for x in (160, 260):
            s.rect(deck, zs, x-1, zs+19, x+1, 0, P['yellow'])
        flood(s, g.moved(BAY_PITCH * .5, h - 22, 4), reach=230, warm=False, power=1.1)
    # Shelf edge lights.
    for u in np.arange(40, w, 105.):
        s.sprite(f.at(u, 1, 118), f.v, WHITE, 1.3, 0)


def keep(seed, berth):
    """Harbour keep in the frame of the gap opposite arm 0: an oblong mass
    under the crown whose nadir face is ranked with hangar galleries."""
    s = Soup('Keep', seed)
    slot = 180.
    mn = np.array([-KEEP_HALF, -KEEP_R - KEEP_DEEP, CEILING - 200.])
    mx = np.array([KEEP_HALF, -KEEP_R + KEEP_DEEP, KEEP_Z])
    if BLOCK:
        s.box(mn, mx, P['hull'])
        return s

    def front(f, w, h):
        # Bottom to top. The middle gallery carries the player's berth.
        y2 = GATE['y'] - 16 - f.o[1]
        ya, yb = y2 - 560, y2 + 560
        bands = [(ya, 'lower'), (slot, 'g1'), (y2 - ya - slot, 'mid'), (slot, 'g2'), (yb - y2 - slot, 'mid'),
                 (slot, 'g3'), (None, 'upper')]
        y = 0.
        for size, kind in bands:
            hh = size if size else h - y
            g = f.moved(0, y)
            if kind == 'lower':
                skin(s, g, w, hh, P['pale'], module=84, alt=P['white'], alt_rate=.2, lamps=.02)
            elif kind == 'mid':
                k = hh * .42
                skin(s, g, w, k, P['hull'], module=80, alt=P['hull2'], lamps=.04)
                trench(s, g.moved(0, k), w, 64, 36, glow=.42)
                skin(s, g.moved(0, k + 64), w, hh - k - 64, P['hull'], module=80, alt=P['pale'], alt_rate=.05, lamps=.03,
                      fittings=.08)
                # External rail stations set into the pressure wall. Leave
                # the central section clear of the D04 approach board.
                for j in (0, 2, 4, 6):
                    x = (2*j+1)*BAY_PITCH
                    s.slab(g, x-324, 236, x+324, 351, 2, 85, P['graphite'], inset=17, bottom=True)
                    s.rect(g, x-279, 267, x+279, 312, 86, P['glass_cool'])
                    s.slab(g, x-301, 314, x+301, 350, 78, 118, P['pale'], inset=8, bottom=True)
                    s.rect(g, x-284, 327, x+284, 333, 119, STRIP)
                    for dx in (-192, 0, 192):
                        s.slab(g, x+dx-9, 252, x+dx+9, 318, 84, 94, P['rail'])
            elif kind == 'upper':
                skin(s, g, w, hh - 130, P['hull'], module=80, alt=P['pale'], alt_rate=.06)
                glazing(s, g.moved(0, hh - 130), w, 130, warm=True)
            else:
                x_gate = GATE['x'] - f.o[0]
                reserve = (x_gate - BAY_PITCH/2, x_gate + BAY_PITCH/2) if kind == 'g2' and berth else None
                gallery(s, g, w, hh, reserve)
                if reserve:
                    # Inbound lights lead from the two brow corners to D04.
                    for side in (-1, 1):
                        x = x_gate + side * 177
                        s.slab(g, x-13, hh-9, x+13, hh+36, 0, 64, P['dark'], inset=5)
                        s.rect(g, x-7, hh, x+7, hh+29, 65, CYAN)
                        s.sprite(g.at(x, hh+12, 67), g.n, ICE, 6, 3)
                    legend(s, g.at(x_gate, hh+81, 8), g.u, g.v, 304, 76, 7)
                    for x in (-112., 0., 112.):
                        s.lamp(g.at(x_gate+x, hh+136, 89), unit(-g.n-g.v*.65), COOL, 1.8, 240.)
            y += hh
        # Exoskeleton fins between pairs of berths carry the brows and shelves.
        nb = int(w // BAY_PITCH)
        off = (w - nb * BAY_PITCH) * .5
        for u in np.arange(off, w + 1, 2 * BAY_PITCH):
            a = f.at(u - 24, 0, -12)
            b = f.at(u + 24, h, 70)
            chamfer_box(s, np.minimum(a, b), np.maximum(a, b), 9,
                        {'*': plated(s, P['pale'], 48, lift=(.8, 1.6), fittings=.06)}, skip='-z')
            s.sprite(f.at(u, h + 6, 60), (0, 1, 0), RED, 4., 2)
            for v in np.arange(120., h, 300.):
                s.sprite(f.at(u, v, 72), f.n, WHITE, 1.5, 0)
        # A pair of heavy angled lift towers at the ends. Their deep noses
        # stand clear of the shelf, with the three docking levels visible.
        for side in (-1, 1):
            x = w/2 + side*(w/2-70)
            s.slab(f, x-104, -74, x+104, h+74, -12, 256, P['graphite'], inset=31, bottom=True)
            for dx in (-49, 49):
                s.tube(f.at(x+dx, 8, 266), f.at(x+dx, h-8, 266), 19, P['rail'], seg=10)
            for y in (ya, y2, yb):
                s.slab(f, x-102, y-82, x+102, y+168, 180, 328, P['pale'], inset=28, bottom=True)
                s.slab(f, x-57, y-27, x+57, y+114, 324, 340, P['oxide'], inset=7)
                s.rect(f, x-42, y+33, x+42, y+48, 341, CYAN)
                s.sprite(f.at(x, y+37, 344), f.n, ICE, 6, 3)
            for y in (-10, h-132):
                s.slab(f, x-96, y, x+96, y+142, 194, 313, P['hull2'], inset=28, bottom=True)
                s.rect(f, x-60, y+49, x+60, y+90, 314, P['glass'])
        # Harbour control projects above the central two slips; the white
        # and red dorsal chevrons are visible along the final approach.
        x = w*.5
        s.slab(f, x-670, h-154, x+670, h+140, 0, 188, P['dark'], inset=68, bottom=True)
        s.rect(f, x-594, h-40, x+594, h+33, 190, P['glass'])
        s.slab(f, x-628, h+35, x+628, h+146, 67, 270, P['pale'], inset=30, bottom=True)
        s.slab(f, x-636, h-112, x+636, h-47, 134, 244, P['oxide'], inset=21, bottom=True)
        for dx in range(-530, 531, 106):
            s.slab(f, x+dx-6, h-58, x+dx+6, h+37, 188, 219, P['rail'])
            s.rect(f, x+dx-32, h-84, x+dx+32, h-75, 245, CYAN)
        for dx in (-428, -332, 332, 428):
            base = f.at(x+dx, h+116, 140)
            peak = base+f.v*(128 if abs(dx)<400 else 272)
            s.stick(base, peak, 9, P['steel'])
            s.stick(base+f.u*44, peak-f.v*72, 6, P['hull2'])
            s.sprite(peak, f.n, RED, 6, 2)

    def flank(f, w, h):
        skin(s, f, w, h * .34, P['hull'], module=110, alt=P['hull2'], lamps=.02)
        trench(s, f.moved(0, h * .34), w, 90, 50, glow=.5)
        skin(s, f.moved(0, h * .34 + 90), w, h * .28, P['hull'], module=110, alt=P['pale'], alt_rate=.08)
        glazing(s, f.moved(0, h * .62 + 90), w, 150, warm=True)
        skin(s, f.moved(0, h * .62 + 240), w, h * .38 - 240, P['pale'], module=110, alt=P['white'], alt_rate=.15)

    def end(f, w, h):
        skin(s, f, w, h, P['hull'], module=110, alt=P['hull2'], alt_rate=.15, lamps=.02)
    chamfer_box(s, mn, mx, 60., {'+z': front, '+y': flank, '-y': flank, '+x': end, '-x': end}, skip='-z')
    return s


def keeps():
    d = keep(29, True)
    other = keep(31, False)
    d.name = 'Keeps'
    for k in (1, 2):
        d.merge(other.placed(spin(k * 2 * math.pi / 3)))
    return d


GX, GY, GZ = GATE['x'], GATE['y'], GATE['z']
CAMERAS = {
    # eye, aim, lens, sun direction (towards the sun), night
    'hero': ((52000, 30000, -22000), (0, 0, 26000), 32, (-.5, .6, -.6), False),
    'side': ((120000, 6000, 26000), (0, 0, 26000), 40, (.3, .5, -.8), False),
    'below': ((20000, -14000, 118000), (0, 0, 24000), 32, (-.5, .5, .6), False),
    'crown': ((-30000, 17000, -30000), (0, 0, -3000), 40, (-.5, .6, -.6), False),
    'throat': ((GX, GY, 2600), (0, -1500, 70000), 24, (-.6, .5, -.3), False),
    'claw': ((26000, -22000, 20000), (0, 2000, 30000), 28, (-.5, .6, -.6), False),
    'arm': ((24000, 9000, 22000), (15000, 2000, 30000), 35, (.6, .5, -.4), False),
    'hull': ((-2000, 5000, 16000), (-8000, -5000, 24000), 28, (-.6, .5, -.3), False),
    'keep': ((2600, GY + 700, 6200), (300, GY, 2000), 35, (.4, .5, .7), False),
    'night': ((52000, 30000, -22000), (0, 0, 26000), 32, (-.5, .6, -.6), True),
    'gate': ((GX + 150, GY + 40, GZ + 420), (GX, GY + 20, GZ), 30, (.4, .5, .7), False),
}


def assemblies(only=None):
    write_gate()
    parts = {'Crown': crown, 'Sail': sail, 'Vanes': vanes, 'Rail': rail, 'Keeps': keeps, 'Ties': ties, 'Pylons': pylons,
             'Arm0': lambda: arm(0), 'Arm1': lambda: arm(1), 'Arm2': lambda: arm(2), 'Cradles': cradles}
    for spec in HULLS:
        parts[spec['name']] = lambda spec=spec: hull(spec)
    for name, fn in parts.items():
        if only and name not in only:
            continue
        yield name, fn()
    if (not only or 'Gate' in only) and not BLOCK:
        import gate
        origin = np.array([GX, GY, GZ])
        for name, soup in gate.build().items():
            soup.origin = origin
            yield name, soup
