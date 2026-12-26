"""STORK, the unmanned hoist that brings the rover down from orbit.

Own axes: nose at -Y, up +Z, z = 0 just clear of the rover's roof kit when the
two are docked. The origin stands over the middle of the rover's four lift eyes.
Two equipment blocks on a keel, tanks slung between them, four gimballed pods
on swept arms well outside the load, and outriggers that fold along the sides.
"""
from form import *
from plating import Plating, shade
from body import oct_
from fittings import Frame, louvres, projector
from wheels import part, place, bar, bush

EYE = ((.845, -1.60), (.885, 1.60))           # above the rover's lift eyes
DOCK = V((0, .58, 2.88))                      # this origin, in the rover's axes
POD = V((3.35, 3.15, .95))
LEG = V((2.45, 2.95, .60))
REACH, STROKE = 3.48, .92                     # hinge to pad, and how much of it telescopes


# ---- equipment blocks -------------------------------------------------------
def section_(y, b, zb, w, zm, zs, t, zt):
    return [V((0, y, zb)), V((b, y, zb)), V((w, y, zm)), V((w, y, zs)), V((t, y, zt)), V((0, y, zt))]


def blocks():
    out = {}
    for way, name in ((-1, 'Fore'), (1, 'Aft')):
        p = Plating(name, (0, way*2.4, .7), mesh)
        full = (1.02, .16, 1.24, .42, .90, .66, 1.24)
        if way < 0:
            st = [section_(-4.02, .30, .52, .46, .62, .80, .30, .93), section_(-3.48, .72, .27, .98, .47, .88, .54, 1.15),
                  section_(-2.95, *full), section_(-1.35, *full)]
        else:
            st = [section_(3.72, .62, .40, .84, .54, .86, .46, 1.10), section_(3.40, .84, .24, 1.06, .46, .89, .58, 1.20),
                  section_(2.95, *full), section_(1.35, *full)]
        keys = ('belly', 'chine', 'side', 'shoulder', 'top')
        for i in range(3):
            for j, k in enumerate(keys):
                m = 'graphite' if k in ('belly', 'chine') or (i == 0 and way < 0) else 'shell'
                tag = '%s %d' % (k, i)
                p.facet(tag, [st[i][j], st[i][j+1], st[i+1][j+1], st[i+1][j]], m,
                        {'side': 'flank', 'shoulder': 'flank'}.get(k, k)+(' tip' if i == 0 else '') if i < 2 else tag)
        for a, tag in ((st[0], 'face'), (st[3], 'inboard')):
            p.facet(tag, a, 'graphite', tag, screws=tag == 'face')
        for q in (1.95,):
            p.cut(['top 2', 'shoulder 2', 'side 2'], (0, way*q, 0), (0, 1, 0))
        p.cut('belly 2', (0, way*2.15, 0), (0, 1, 0))
        # winch wells in the belly, over the lift eyes
        x, y = EYE[0] if way < 0 else EYE[1]
        out[name+' winch'] = p.pocket('belly 2', 'z', oct_(x-.02, y, .27, .40, .03), .27, 'graphite', 'seal', up=(0, 1, 0))
        out[name+' cooler'] = p.pocket('top 2', 'z', oct_(0, way*2.45, .92, .74, .06), .07, 'graphite', 'seal', up=(0, way, 0))
        out[name+' port'] = p.pocket('side 2', 'x', oct_(way*1.62, .66, .36, .22, .03), .05, 'graphite', 'graphite')
        p.hatch('shoulder 2', 'z', oct_(.94, way*2.45, .26, .70, .03), 'shell')
        out[name+' jets'] = p.pocket('side 1', 'x', oct_(way*(3.22 if way < 0 else 3.17), .675, .30, .24, .05), .075, 'graphite', 'seal')
        if way < 0:
            out['eye'] = p.pocket('face', 'y', oct_(0, .725, .50, .19, .03), .10, 'graphite', 'seal')
            p.hatch('top 1', 'z', oct_(0, -3.20, .56, .30, .04), 'shell')
            # the nose is built in rings: a cap over the sensors, and a bay behind it
            p.cut(['top 0', 'shoulder 0', 'side 0', 'chine 0'], (0, -3.80, 0), (0, 1, 0))
            out['array'] = p.pocket('top 0', 'z', oct_(0, -3.635, .46, .20, .035), .022, 'graphite', 'seal', up=(0, -1, 0))
            out['cheek'] = p.pocket('side 0', 'x', oct_(-3.635, .675, .20, .150, .030), .060, 'graphite', 'seal')
            p.hatch('shoulder 1', 'z', oct_(.775, -3.215, .20, .30, .03), 'shell')
            p.hatch('chine 1', 'z', oct_(.62, -3.20, .30, .26, .03), 'graphite')
            p.hatch('side 2', 'x', oct_(-2.42, .74, .52, .20, .03), 'shell')
        else:
            out['stern'] = p.pocket('face', 'y', oct_(0, .74, .86, .30, .04), .08, 'graphite', 'graphite')
        p.finish(pitch=.5)
    return out


def keel():
    """The beam and the open bay between the blocks: tanks, frames and lines."""
    p = Plating('Keel beam', (0, 0, .85), mesh)
    a, b = [section_(y, .20, .46, .30, .56, 1.02, .20, 1.14) for y in (-1.36, 1.36)]
    for j, k in enumerate(('belly', 'chine', 'side', 'shoulder', 'top')):
        p.facet(k, [a[j], a[j+1], b[j+1], b[j]], 'graphite', 'web' if k in ('side', 'chine', 'belly') else 'cap')
    for y in (-.68, 0, .68):
        p.cut('side', (0, y, 0), (0, 1, 0))
    p.finish(pitch=.4)
    for s in SIDES:
        S = lambda *q: V((s*q[0], q[1], q[2]))
        # longerons and lacing carry the arms' load across the bay
        for x, z in ((1.16, .36), (1.16, .95)):
            beam('Truss | longeron', S(x, -1.38, z), S(x, 1.38, z), .055, .055, 'graphite', .006)
        for k in range(4):
            y0, y1 = -1.36+.68*k, -.68+.68*k
            lo, hi = (S(1.16, y0, .36), S(1.16, y1, .95)) if k % 2 == 0 else (S(1.16, y0, .95), S(1.16, y1, .36))
            cyl('Truss | lacing', lo, hi, .019, 'graphite', 0, 12)
            for q in (lo, hi):
                box('Truss | gusset', q, (.022, .15, .12), 'graphite', .004)
        for y in (-.68, 0, .68):
            cyl('Truss | post', S(1.16, y, .36), S(1.16, y, .95), .019, 'graphite', 0, 12)
            beam('Truss | cross tie', S(.28, y, .40), S(1.16, y, .36), .030, .040, 'graphite', .004)
            beam('Truss | roof tie', S(.28, y, 1.06), S(1.16, y, .97), .030, .030, 'graphite', .004)
        tank(s)


def tank(s):
    c, r, half = V((s*.715, 0, .665)), .345, 1.20
    dome = [(r*sin(a), r*.72*(1-cos(a))) for a in [pi/2*i/8 for i in range(9)]]
    prof = [(-half+h, max(d, .001)) for d, h in dome]+[(half-h, max(d, .001)) for d, h in dome[::-1]]
    loft('Tank', [[(c.x+q*cos(tau*k/40), y, c.z+q*sin(tau*k/40)) for k in range(40)] for y, q in prof], 'tank', 0, True)
    for y in (-.92, -.68, 0, .68, .92):
        w = .022 if abs(y) == .92 else .034
        turn('Tank | strap', (c.x, y, c.z), Y, [(-w, r+.001), (-w, r+.007), (w, r+.007), (w, r+.001)], 'dark steel', 40)
        box('Tank | turnbuckle', (c.x+s*(r+.012)*cos(.5), y, c.z+(r+.012)*sin(.5)), (.030, .050, .060), 'steel', .004, (0, -s*.5, 0))
    for t in SIDES:
        disc('Tank | manhole', (c.x, t*(half+.002), c.z), Y, .085, .030, 'dark steel', .005, 32)
        for k in range(10):
            a = tau*k/10
            disc('Tank | bolt', (c.x+.069*cos(a), t*(half+.020), c.z+.069*sin(a)), Y, .007, .010, 'steel', 0, 6)
        for q, m in ((-.10, 'steel'), (.10, 'steel')):
            roundline('Tank | feed', [(c.x+q, t*(half-.02), c.z+.10), (c.x+q, t*(half+.075), c.z+.12), (c.x+q*.6, t*(half+.08), c.z+.30), (s*.45, t*(half+.08), 1.05), (s*.30, t*(half-.05), 1.05)],
                      .014, m, .05)
    # insulation seams and the hazard plate
    text3('LOX' if s < 0 else 'CH4', (c.x+s*.243, -.34, c.z+.249), s*Y, V((-s*.7, 0, .7)), .085, 'stencil', 1.1)


# ---- arms and pods ------------------------------------------------------------
def arms():
    """Box booms, deep at the root, with the webs lightened."""
    for way in SIDES:
        p = Plating('Boom', (2.1, way*2.75, .84), mesh, fold=.010)
        def rib(x, y, z, c, h, k):
            return [V((x, y+a, z+b)) for a, b in ((-c, -h+k), (-c, h-k), (-c+k, h), (c-k, h), (c, h-k), (c, -h+k), (c-k, -h), (-c+k, -h))]
        rows = [rib(1.10, way*2.40, .69, .42, .245, .090), rib(1.70, way*2.625, .785, .350, .212, .078), rib(2.76, way*3.02, .945, .235, .150, .055)]
        names = ('web a', 'edge a', 'top', 'edge b', 'web b', 'low b', 'under', 'low a')
        for i in range(2):
            for k in range(8):
                a, b = rows[i], rows[i+1]
                j = (k+1) % 8
                q = [a[k], a[j], b[j], b[k]]
                m = 'graphite' if k in (5, 6, 7) else 'shell'
                sheet = {'edge a': 'top', 'edge b': 'top', 'low a': 'under', 'low b': 'under'}.get(names[k], names[k])
                p.facet('%s %d' % (names[k], i), q, m, sheet+(' root' if i == 0 else ''))
        for k in ('web a', 'web b'):
            z0, z1 = lambda x: .69+.1545*(x-1.10), None
            for x0, x1, tag in ((1.22, 1.60, 0), (1.84, 2.18, 1), (2.28, 2.60, 1)):
                h0, h1 = .118-.034*(x0-1.1), .118-.034*(x1-1.1)
                p.pocket('%s %d' % (k, tag), 'y', [(x0, z0(x0)-h0), (x1, z0(x1)-h1), (x1, z0(x1)+h1*.2), (x1-.06, z0(x1-.06)+h1), (x0+.05, z0(x0+.05)+h0), (x0, z0(x0)+h0*.4)], .05, 'graphite', 'seal')
        p.finish(pitch=.42)
        for s in SIDES:
            # what the lightening holes show: conduit and a feed line running to the pod
            mid = lambda x: way*(2.40+(x-1.10)*.375) if x < 1.7 else way*(2.625+(x-1.70)*.3726)
            wide = lambda x: .40-(x-1.10)*.0917 if x < 1.7 else .345-(x-1.70)*.1038
            for e in SIDES:
                for dz, r, m in ((.040, .017, 'steel'), (.000, .011, 'ochre'), (-.036, .020, 'dark steel')):
                    roundline('Boom | feed', [(s*x, mid(x)+e*(wide(x)-.026), .69+.1545*(x-1.10)+dz) for x in (1.19, 1.70, 2.63)], r, m, .05)
                for x in (1.41, 2.01, 2.44):
                    box('Boom | saddle', (s*x, mid(x)+e*(wide(x)-.030), .69+.1545*(x-1.10)), (.030, .05, .15), 'graphite', .004, (0, 0, s*way*.36))
            S = lambda x, y, z: V((s*x, way*y, z))
            loft('Yoke | knuckle', [[S(x, 3.03+(POD.y-3.03)*f+a*c, .945+b*h) for a, b in ((-1, -.5), (-.5, -1), (.5, -1), (1, -.5), (1, .5), (.5, 1), (-.5, 1), (-1, .5))]
                                   for x, c, h, f in ((2.735, .245, .160, 0), (2.80, .225, .165, .5), (2.88, .175, .165, 1), (2.90, .160, .150, 1))], 'graphite', .008)
            disc('Yoke | bearing', S(2.925, POD.y, POD.z), X, .150, .060, 'dark steel', .008, 40)
            for k in range(8):
                a = tau*k/8
                disc('Yoke | bolt', V((s*2.900, way*POD.y+.128*cos(a), POD.z+.128*sin(a))), X, .010, .030, 'steel', 0, 6)
            # the jack that tilts the pod: horn on its drum, lug on the boom
            horn, lug = S(2.932, POD.y-.02, POD.z+.268), S(2.36, 2.96, 1.100)
            bar('Yoke | horn', S(2.932, POD.y, POD.z+.10), horn+Z*.020, (.040, .110), (.036, .046), 'graphite', X)
            box('Yoke | lug', lug-Z*.020, (.085, .070, .062), 'graphite', .008, (0, 0, s*way*.36))
            cyl('Yoke | jack', lug, lug.lerp(horn, .60), .031, 'graphite', .003, 20)
            cyl('Yoke | jack gland', lug.lerp(horn, .57), lug.lerp(horn, .63), .037, 'dark steel', .003, 20)
            cyl('Yoke | jack rod', lug.lerp(horn, .58), horn, .017, 'rod', 0, 14)
            for q in (horn, lug):
                disc('Yoke | jack pin', q, Y, .015, .076, 'steel', .002, 12)
            # hinge of the leg, and the socket of its brace
            for d in (-.075, .075):
                side('Leg | ear', s, LEG.x+d-.012, [(way*y, z) for y, z in ((2.80, .80), (3.10, .82), (3.035, .575), (2.985, .53), (2.915, .53), (2.865, .575))], .024, 'graphite', .004)
            disc('Leg | axle', S(LEG.x, LEG.y, LEG.z), X, .030, .21, 'steel', .003, 20)
            for d in (-.045, .045):
                nose('Brace | ear', way*BRACE.y+d-.008, [(s*(BRACE.x+u), z) for u, z in ((-.09, .66), (.09, .68), (.035, .50), (-.035, .50))], .016, 'graphite', .003)
            disc('Brace | pin', S(*BRACE), Y, .016, .13, 'steel', .002, 14)
            # lines along the top aft edge, in clips, with slack at the pod
            for d, r, m in ((0, .016, 'ochre'), (.040, .012, 'steel'), (.072, .012, 'steel')):
                roundline('Boom | line', [S(1.20, 2.13+d, .915), S(1.72, 2.36+d, .990), S(2.70, 2.86+d, 1.105), S(2.86, 2.99+d*.6, 1.13), S(3.02, 3.02+d*.6, 1.17)], r, m, .07)
            for t in (.08, .36, .64, .92):
                q = S(1.72, 2.396, .985).lerp(S(2.70, 2.896, 1.100), t)
                box('Boom | line clip', q, (.026, .14, .030), 'dark steel', .004, (0, 0, s*way*.47))


BRACE = V((1.72, 2.70, .545))                 # on the boom; the other end is on the leg
GRIP = -1.02


def lozenge(z, rx, front, back, cx):
    """Half the outline of a cowl from above. Its corners are taken off at one slope at every height, so all its plates stay flat."""
    return [V((0, back, z)), V((rx-cx, back, z)), V((rx, back-cx*1.5, z)), V((rx, -front+cx*1.9, z)), V((rx-cx, -front, z)), V((0, -front, z))]


def pod():
    """A long low cowl with the engine hung under it in the open: pumps, manifold, and a bell made of tubes. +Y is its back."""
    with part('pod'):
        p = Plating('Pod', (0, 0, .15), mesh, fold=.014)
        rings = [lozenge(.455, .150, .50, .42, .085), lozenge(.395, .270, .74, .60, .150), lozenge(.215, .400, 1.00, .80, .235),
                 lozenge(-.040, .420, 1.06, .85, .250), lozenge(-.190, .345, .90, .72, .205)]
        for i, (tag, m) in enumerate((('cap', 'graphite'), ('brow', 'shell'), ('body', 'shell'), ('skirt', 'graphite'))):
            a, b = rings[i], rings[i+1]
            for k in range(5):
                sheet = {'cap': 'cap', 'brow': 'brow %d' % k, 'body': 'body %d' % k, 'skirt': 'skirt %d' % k}[tag]
                p.facet('%s %d' % (tag, k), [a[k], a[k+1], b[k+1], b[k]], m, sheet, screws=tag in ('brow', 'body'))
        p.facet('lid', rings[0], 'graphite', 'cap', screws=False)
        p.facet('sole', rings[4], 'graphite', 'sole', screws=False)
        flank = p.pocket('brow 2', 'x', oct_(-.04, .306, .74, .104, .022), .050, 'graphite', 'seal')
        ends = [p.pocket('body %d' % k, 'y', oct_(0, .088, .25, .150, .028), .070, 'graphite', 'seal') for k in (0, 4)]
        jets = p.pocket('body 2', 'x', oct_(.275, .092, .21, .185, .040), .070, 'graphite', 'seal')
        p.hatch('body 2', 'x', oct_(-.215, .122, .50, .110, .028), 'shell')
        p.cut(['body 2', 'skirt 2'], (0, .115, 0), (0, 1, 0))
        p.hatch('lid', 'z', oct_(0, -.04, .17, .56, .03), 'graphite')
        p.finish(pitch=.40)
        # radiators along the shoulders, vents at both ends
        for q in SIDES:
            f = Frame.of(flank, q)
            louvres(f, .71, .115, 5, .55, .034, d=.026)
            for u in (-.18, .18):
                f.box('Pod | louvre rib', (u, 0, .040), (.013, .122, .012), 'graphite', .002)
            f = Frame.of(jets, q)
            if q > 0:
                quad(f)
            else:                                        # inboard they would foul the yoke
                f.box('Pod | blank', (0, 0, .045), (.20, .175, .012), 'graphite', .004)
        for q in ends:
            louvres(Frame.of(q), .235, .135, 5, .62, .036, d=.034)
        for q in SIDES:
            for y in (-.37, -.13, .12) if q > 0 else (-.37, .37):
                box('Pod | latch bed', (q*.402, y, .196), (.010, .058, .076), 'graphite', .003)
                box('Pod | latch', (q*.410, y, .182), (.014, .034, .046), 'dark steel', .004)
                cyl('Pod | latch pin', (q*.412, y-.024, .206), (q*.412, y+.024, .206), .006, 'steel', 0, 10)
                box('Pod | keeper', (q*.399, y, .226), (.014, .030, .018), 'steel', .003)
            for y in (-.32, -.11):
                box('Pod | hinge', (q*.4215, y, .062), (.010, .052, .020), 'dark steel', .003)
        for y in (-.27, .22):
            box('Pod | eye foot', (0, y, .458), (.050, .080, .010), 'dark steel', .003)
            ring('Pod | eye', (0, y, .480), X, .020, .006, 'steel', 20, 8)
        # the drum it turns on goes through the cowl and carries the engine's frame
        turn('Pod | trunnion boss', (-.300, 0, 0), -X, [(0, .215), (.148, .215), (.155, .207), (.159, .190), (.159, 0)], 'graphite', 48)
        ring('Pod | trunnion collar', (-.418, 0, 0), X, .216, .010, 'dark steel', 48, 8)
        disc('Pod | trunnion plate', (-.452, 0, 0), X, .175, .022, 'dark steel', .004, 40)
        for k in range(12):
            a = tau*k/12
            disc('Pod | bolt', (-.464, .155*cos(a), .155*sin(a)), X, .009, .012, 'steel', 0, 6)
        turn('Bay | frame', (0, 0, 0), Z, [(-.180, .300), (-.180, .372), (-.192, .384), (-.262, .384), (-.274, .372), (-.274, .300), (-.250, .286), (-.204, .286)], 'graphite', 56)
        for k in range(16):
            a = tau*(k+.5)/16
            disc('Bay | frame bolt', (.386*cos(a), .386*sin(a), -.227), (cos(a), sin(a), 0), .009, .012, 'steel', 0, 6)
        # powerhead: dome, injector flange, ring main
        turn('Engine | dome', (0, 0, 0), Z, [(-.180, .0), (-.180, .205), (-.265, .205), (-.290, .190), (-.300, .240), (-.306, .246), (-.334, .246), (-.340, .240), (-.348, .180), (-.395, .150), (-.420, .150)], 'dark steel', 48)
        ring('Engine | ring main', (0, 0, -.368), Z, .232, .027, 'steel', 56, 12)
        for k in range(12):
            a = tau*k/12
            u, t = V((cos(a), sin(a), 0)), V((-sin(a), cos(a), 0))
            disc('Engine | stud', u*.226+Z*-.298, Z, .009, .020, 'steel', 0, 6)
            roundline('Engine | feeder', [u*.232+Z*-.385, u*.226+Z*-.425, u*.178+Z*-.455], .0095, 'burnt' if k % 3 else 'ochre', .02)
        # turbopumps fore and aft of it, each with its volute and its drain
        for q in SIDES:
            turn('Pump | case', (0, q*.400, -.282), q*Y, [(0, 0), (0, .050), (.014, .074), (.070, .078), (.078, .100), (.084, .106), (.118, .106), (.124, .100), (.130, .076), (.215, .070), (.228, .058), (.232, .040), (.232, 0)], 'dark steel', 36)
            for k in range(8):
                a = tau*(k+.5)/8
                disc('Pump | bolt', (.092*cos(a), q*.528, -.282+.092*sin(a)), Y, .008, .016, 'steel', 0, 6)
            for x in (-.062, .062):
                box('Pump | hanger', (x, q*.470, -.215), (.018, .050, .075), 'graphite', .003)
            for x, r, m in ((-.055, .024, 'steel'), (.050, .017, 'burnt')):
                roundline('Pump | delivery', [(x, q*.500, -.350), (x, q*.500, -.405), (x*.8, q*.350, -.405), (x*.7, q*.222, -.372)], r, m, .045)
            roundline('Pump | supply', [(.085, q*.590, -.262), (.130, q*.590, -.262), (.130, q*.590, -.170)], .022, 'steel', .035)
        # gimbal jacks from the frame to the bell
        for k in range(4):
            a = tau*(k+.5)/4
            u = V((cos(a), sin(a), 0))
            lo, hi = u*.268+Z*-.590, u*.350+Z*-.262
            cyl('Engine | jack', hi, hi.lerp(lo, .58), .021, 'graphite', .002, 16)
            cyl('Engine | jack rod', hi.lerp(lo, .55), lo, .011, 'rod', 0, 12)
            box('Engine | jack foot', lo-u*.012, (.040, .040, .034), 'dark steel', .004, (0, 0, a))
        # the bell: a wall of cooling tubes with hoops round it
        bell = ((-.412, .150), (-.440, .138), (-.470, .146), (-.510, .176), (-.560, .216), (-.620, .256), (-.690, .293), (-.760, .321), (-.820, .339), (-.846, .345))
        n = 60
        rows = []
        for z, r in bell:
            h = .0035+.0045*r/.345
            rows.append([((r+h*k)*cos(tau*(i+j/4)/n), (r+h*k)*sin(tau*(i+j/4)/n), z) for i in range(n) for j, k in enumerate((0, .75, 1, .75))])
        shade(loft('Bell | tubes', rows, 'hot steel', cap=False), 1.1)
        for z, r, w in ((-.560, .224, .010), (-.660, .286, .009), (-.752, .327, .009)):
            turn('Bell | hoop', (0, 0, z), Z, [(-w, r-.010), (-w, r+.009), (-w*.6, r+.013), (w*.6, r+.013), (w, r+.009), (w, r-.010)], 'dark steel', 64)
        turn('Bell | lip', (0, 0, 0), Z, [(-.832, .340), (-.832, .358), (-.838, .363), (-.850, .363), (-.856, .357), (-.856, .338)], 'hot steel', 72)
        ring('Bell | collector', (0, 0, -.612), Z, .278, .021, 'burnt', 60, 10)
        turn('Nozzle | liner', (0, 0, 0), Z, [(-.855, .340), (-.80, .327), (-.72, .300), (-.64, .260), (-.57, .215), (-.51, .165), (-.47, .130), (-.44, .125), (-.44, 0),
             (-.430, 0), (-.430, .134), (-.470, .142), (-.51, .173), (-.57, .222), (-.64, .267), (-.72, .306), (-.80, .333), (-.855, .345)], 'burnt', 64)
        for z, r in ((-.60, .235), (-.70, .291), (-.78, .320)):
            ring('Nozzle | cooling ring', (0, 0, z), Z, r-.002, .004, 'hot steel', 56, 6)
        turn('Nozzle | core', (0, 0, 0), Z, [(-.535, .184), (-.530, .0)], 'plume', 40)
    for s in SIDES:
        with part('pod marks '+('R' if s < 0 else 'L')):
            text3('JET  BLAST   /   KEEP  CLEAR  8 M', (s*.4168, -.215, .022), s*Y, Z, .030, 'stencil', 1.1)
        for way in SIDES:
            q = (s*POD.x, way*POD.y, POD.z)
            place('pod', q, flip=s < 0)
            place('pod marks '+('R' if s < 0 else 'L'), q)


def quad(f):
    """Four attitude jets sunk in a well, canted out of it."""
    f.box('Jets | valve block', (0, 0, .018), (.13, .11, .034), 'dark steel', .008)
    for u, v in ((-1, 0), (1, 0), (0, 1), (0, -1)):
        d = (f.u*u+f.v*v+f.n*.55).normalized()
        turn('Jets | cone', f.at(u*.050, v*.042, .026), d, [(0, .012), (.004, .016), (.050, .030), (.054, .030), (.054, .027), (.012, .010), (.012, 0)], 'hot steel', 18)


# ---- legs ------------------------------------------------------------------------
ANKLE = REACH-.115                            # hinge to the pin the foot turns on


def column(name, rows, m, c=.014):
    """Box section down the leg. rows: (z, half across, half along)."""
    o = loft(name, [[V((a, b, z)) for a, b in ((-x+c, -y), (x-c, -y), (x, -y+c), (x, y-c), (x-c, y), (-x+c, y), (-x, y-c), (-x, -y+c))] for z, x, y in rows], m)
    shade(o, .5)
    return o


def legs():
    """Outriggers: a flanged box, a second box that slides out of it on a jack, and a hinged sole that folds against them."""
    L = REACH-STROKE
    end = -(L-.26)
    with part('leg'):
        disc('Leg | boss', (0, 0, 0), X, .064, .116, 'dark steel', .004, 32)
        column('Leg | web', [(.030, .040, .040), (-.050, .052, .068), (-.200, .052, .078), (end, .052, .078)], 'graphite')
        for q in SIDES:
            loft('Leg | flange', [[V((x, q*y, z)) for x, y in ((-w, h), (w, h), (w, h+.016), (w-.006, h+.022), (-w+.006, h+.022), (-w, h+.016))]
                                  for z, w, h in ((-.105, .050, .068), (-.260, .080, .076), (end+.06, .080, .076))], 'shell', .002)
            for z in (-.40, -.72, -1.32, -1.64, -1.96):
                box('Leg | rib', (q*.064, 0, z), (.024, .150, .013), 'graphite', .002)
            for z in (-.32, -.56, -.86, -1.18, -1.48, -1.80, -2.12):
                for t in SIDES:
                    disc('Leg | bolt', (t*.058, q*.099, z), Y, .008, .010, 'steel', 0, 6)
        column('Leg | brace collar', [(GRIP+.060, .080, .099), (GRIP+.050, .090, .110), (GRIP-.050, .090, .110), (GRIP-.060, .080, .099)], 'dark steel')
        column('Leg | gland', [(end+.090, .078, .098), (end+.078, .092, .112), (end-.030, .092, .112), (end-.046, .078, .098), (end-.046, .046, .066)], 'dark steel')
        column('Leg | wiper', [(end-.044, .060, .080), (end-.062, .056, .076), (end-.062, .044, .064)], 'rubber')
        for q in SIDES:
            for y in (-.070, 0, .070):
                disc('Leg | gland bolt', (q*.094, y, end+.022), X, .009, .012, 'steel', 0, 6)
        # the jack that runs the inner box out, on the outer side
        turn('Leg | jack', (.108, 0, 0), -Z, [(.300, 0), (.300, .024), (.312, .032), (.350, .032), (.356, .027), (1.56, .027), (1.566, .033), (1.615, .033), (1.622, .024), (1.622, .013)], 'graphite', 24)
        box('Leg | jack mount', (.086, 0, -.330), (.060, .060, .050), 'dark steel', .005)
        for z in (-.86, -1.48):
            box('Leg | jack saddle', (.092, 0, z), (.050, .078, .026), 'dark steel', .004)
        for y, r, m in ((.034, .009, 'rubber'), (.054, .007, 'ochre')):
            roundline('Leg | hose', [(.030, y, .066), (.068, y, .020), (.070, y, -.30), (.070, y, -1.50), (.108, y*.6, -1.53)], r, m, .05)
        text3('STAND  CLEAR', (.0535, -.030, -.60), -Z, Y, .040, 'stencil', 1.1)
    with part('foot'):
        column('Foot | inner', [(-(L-1.10), .040, .060), (-(REACH-.185), .040, .060)], 'steel', .010)
        column('Foot | ankle', [(-(REACH-.215), .042, .062), (-(REACH-.208), .054, .072), (-(REACH-.176), .054, .072), (-(REACH-.166), .044, .060)], 'dark steel')
        for q in SIDES:
            side('Foot | cheek', q, .030, [(-.042, -(REACH-.185)), (.042, -(REACH-.185)), (.036, -(ANKLE+.018)), (.016, -(ANKLE+.034)), (-.016, -(ANKLE+.034)), (-.036, -(ANKLE+.018))], .015, 'dark steel', .003)
        box('Foot | jack lug', (.080, 0, -(REACH-.192)), (.082, .036, .030), 'dark steel', .004)
        cyl('Foot | jack rod', (.108, 0, -(REACH-.192)), (.108, 0, -(REACH-.192)+1.70), .013, 'rod', 0, 16)
    with part('sole'):
        plan = [(-.100, -.170), (.100, -.170), (.170, -.095), (.170, .230), (.095, .350), (-.095, .350), (-.170, .230), (-.170, -.095)]
        loft('Sole | plate', [[V((x*k, .06+(y-.06)*k, z)) for x, y in plan] for z, k in ((-.103, .955), (-.096, 1), (-.080, 1), (-.074, .965))], 'graphite', .002)
        for y in (-.115, -.035, .045, .125, .205, .285):
            box('Sole | cleat', (0, y, -.109), (.30 if y < .25 else .22, .022, .012), 'dark steel', .003)
        box('Sole | lug', (0, 0, -.038), (.056, .064, .080), 'dark steel', .006)
        disc('Sole | pin', (0, 0, 0), X, .017, .112, 'steel', .003, 16)
        for a, b in (((0, .025, -.045), (0, .315, -.071)), ((0, -.025, -.045), (0, -.145, -.071))):
            bar('Sole | rib', a, b, (.020, .066), (.016, .010), 'graphite')
        for q in SIDES:
            bar('Sole | rib', (q*.022, .010, -.045), (q*.145, .10, -.071), (.018, .060), (.016, .010), 'graphite')
            for y in (-.10, .20):
                disc('Sole | bolt', (q*.125, y, -.072), Z, .010, .012, 'steel', 0, 6)
    # telescoping drag brace: drawn along -Z from the boom; the game aims it
    v = V((LEG.x, LEG.y, LEG.z+GRIP))-BRACE
    with part('brace'):
        turn('Brace | tube', (0, 0, 0), -Z, [(-.02, .016), (-.02, .030), (.03, .036), (.06, .036), (.07, .030), (.66, .030), (.665, .036), (.70, .036), (.705, .022)], 'graphite', 20)
    with part('brace-rod'):
        turn('Brace | rod', (0, 0, 0), Z, [(-.02, .016), (.02, .028), (.05, .028), (.055, .0195), (.80, .0195), (.80, 0)], 'rod', 18)
    for s in SIDES:
        for way in SIDES:
            q = V((s*v.x, way*v.y, v.z))
            r = (-Z).rotation_difference(q).to_euler()
            place('brace', (s*BRACE.x, way*BRACE.y, BRACE.z), r)
            place('brace-rod', V((s*BRACE.x, way*BRACE.y, BRACE.z))+q, r)
    for way in SIDES:
        for s in SIDES:
            for label in ('leg', 'foot'):
                place(label, (s*LEG.x, way*LEG.y, LEG.z), flip=s < 0)
            place('sole', (s*LEG.x, way*LEG.y, LEG.z-ANKLE), (0, 0, 0 if way > 0 else pi), flip=s < 0)


# ---- what is fitted ----------------------------------------------------------------
def winches(fr):
    for name, (x, y) in zip(('Fore', 'Aft'), EYE):
        for s in SIDES:
            c = V((s*x, y, .305))
            turn('Winch | drum', c-X*.0, X, [(-.100, .035), (-.100, .096), (-.090, .098), (-.088, .066), (.088, .066), (.090, .098), (.100, .096), (.100, .035)], 'dark steel', 36)
            for k in range(11):
                ring('Winch | wrap', c+X*(-.075+.015*k), X, .0705, .0078, 'cable', 32, 6)
            box('Winch | motor', c+V((s*-.02, .0, .10)), (.20, .16, .06), 'graphite', .012)
            # fairlead: the line leaves through a hardened ring with a soft landing cup under it
            turn('Winch | fairlead', (s*x, y, .155), -Z, [(0, .030), (0, .075), (.012, .085), (.035, .080), (.040, .055), (.030, .032)], 'steel', 32)
            turn('Winch | cup', (s*x, y, .118), -Z, [(0, .080), (.010, .098), (.050, .118), (.058, .112), (.045, .085), (.010, .060)], 'rubber', 32)
    with part('hook'):
        # clips on the eye: swivel, body and a sprung gate. Origin at the eye's bore
        turn('Hook | ferrule', (0, 0, .172), Z, [(0, .018), (.005, .031), (.052, .031), (.060, .026), (.060, 0)], 'dark steel', 24)
        turn('Hook | collar', (0, 0, .190), Z, [(0, .030), (0, .0335), (.020, .0335), (.020, .030)], 'ochre', 24)
        turn('Hook | sleeve', (0, 0, .230), Z, [(0, .025), (.050, .024), (.150, .019), (.156, .012), (.156, 0)], 'rubber', 20)
        turn('Hook | swivel', (0, 0, .145), Z, [(0, .020), (.004, .028), (.026, .028), (.030, .020)], 'dark steel', 24)
        for q in SIDES:
            side('Hook | cheek', q, .016, [(-.038, .150), (.038, .150), (.046, .080), (.030, -.012), (.0, -.030), (-.030, -.012), (-.046, .080)], .012, 'dark steel', .003)
        box('Hook | bridge', (0, 0, .118), (.034, .070, .050), 'dark steel', .004)
        disc('Hook | pin', (0, 0, 0), X, .013, .066, 'steel', .002, 16)
        box('Hook | flag', (0, .046, .10), (.020, .006, .060), 'ochre', .001)


def fit(fr):
    for name, way in (('Fore', -1), ('Aft', 1)):
        f = Frame.of(fr[name+' cooler'])
        louvres(f, .90, .72, 14, .55, .058, d=.040)
        for u in (-.23, .23):
            f.box('Cooler | rib', (u, 0, .056), (.018, .73, .016), 'graphite', .002)
        for s in SIDES:
            f = Frame.of(fr[name+' port'], s)
            f.box('Port | plate', (0, 0, .010), (.33, .19, .012), 'graphite', .003)
            for u, m in ((-.10, 'steel'), (0, 'steel'), (.10, 'ochre')):
                f.turn('Port | coupling', (u, .012, .016), [(0, .038), (.012, .038), (.016, .034), (.016, .026), (.006, .024), (.006, 0)], 'steel', 28)
                f.turn('Port | cap', (u, .012, .020), [(0, .022), (.014, .022), (.018, .018), (.018, 0)], m, 20)
            f.text('LOX      CH4      PWR', (0, -.062, .0165), .014, 'print', 1.1)
        for s in SIDES:
            quad(Frame.of(fr[name+' jets'], s))
    # the sensor head
    f = Frame.of(fr['eye'])
    f.box('Eye | block', (0, 0, .030), (.44, .14, .05), 'dark steel', .008)
    for u, r in ((-.15, .046), (.15, .046), (0, .030)):
        f.turn('Eye | barrel', (u, 0, .05), [(0, r+.010), (.036, r+.010), (.040, r+.006), (.040, r), (.018, r*.84), (.018, 0)], 'graphite', 32)
        f.turn('Eye | lens', (u, 0, .066), [(0, r*.84), (.006, r*.6), (.009, 0)], 'lens', 28)
    for u in (-.075, .075):
        projector(f, u, 0, .05, .10)
    f = Frame.of(fr['stern'])
    f.box('Stern | panel', (0, 0, .010), (.82, .26, .014), 'graphite', .004)
    f.box('Stern | field', (-.10, 0, .018), (.46, .17, .003), 'shell', .001)
    f.text('STORK', (-.10, .022, .0205), .085, 'stencil', 1.08)
    f.text('HALCYON  EXPEDITION   /   L-2', (-.10, -.050, .0205), .0155, 'stencil', 1.1)
    f.turn('Stern | coupling', (.27, 0, .018), [(0, .070), (.014, .070), (.018, .064), (.018, .050), (.008, .046), (.008, 0)], 'steel', 36)
    f.turn('Stern | cap', (.27, 0, .026), [(0, .044), (.016, .044), (.020, .038), (.020, 0)], 'ochre', 32)
    snout(fr)
    for s in SIDES:
        S = lambda *q: V((s*q[0], q[1], q[2]))
        f = Frame.plate(V((1.24, -2.95, .42)), V((1.24, -1.35, .42)), V((1.24, -1.35, .90)), V((1.24, -2.42, .66)), s)
        f = Frame.plate(V((1.24, 1.35, .42)), V((1.24, 2.95, .42)), V((1.24, 2.95, .90)), V((1.24, 2.30, .66)), s)
        # belly: work lights looking down the lines, altimeter, landing pads for the roof
        for y in (-2.52, 2.52):
            g = Frame(S(.62, y, .158), V((s, 0, 0)), V((0, 1, 0)), V((0, 0, -1)))
            g.box('Work light | bed', (0, 0, .008), (.34, .15, .020), 'dark steel', .004)
            for u in (-.10, 0, .10):
                projector(g, u, 0, .085, .11)
        for y in (-1.95, 1.95):
            box('Dock | foot', S(.42, y, .135), (.20, .26, .05), 'graphite', .008)
            box('Dock | pad', S(.42, y, .095), (.18, .24, .035), 'rubber', .012)
        # position lights
        box('Beacon | bed', S(1.246, -2.80, .80), (.010, .15, .055), 'graphite', .003)
        box('Beacon', S(1.252, -2.80, .80), (.008, .12, .030), 'lamp red' if s > 0 else 'lamp green', .002)
        # rails to walk it by
        roundline('Rail', [S(.70, -2.90, 1.24), S(.70, -2.88, 1.31), S(.70, -1.42, 1.31), S(.70, -1.40, 1.24)], .013, 'graphite', .04)
        roundline('Rail', [S(.70, 2.90, 1.24), S(.70, 2.88, 1.31), S(.70, 1.42, 1.31), S(.70, 1.40, 1.24)], .013, 'graphite', .04)
        for y in (-2.89, -2.15, -1.41, 2.89, 2.15, 1.41):
            box('Rail | foot', S(.70, y, 1.242), (.044, .06, .012), 'graphite', .003)
    disc('Altimeter | bed', (0, -2.3, .155), Z, .13, .02, 'dark steel', .004, 36)
    turn('Altimeter', (0, -2.3, .150), -Z, [(0, .11), (.030, .10), (.055, .07), (.066, .03), (.068, 0)], 'lens', 36)
    # comms: a dish on the keel, blades and a strobe
    turn('Dish | mast', (0, .55, 1.13), Z, [(0, .060), (.02, .060), (.03, .036), (.16, .034), (.17, 0)], 'graphite', 24)
    d = V((0, .55, .97+.34)); ax = V((.35, .45, .82)).normalized()
    turn('Dish', d, ax, [(0, .0), (.004, .10), (.030, .23), (.052, .30), (.060, .30), (.036, .23), (.010, .10), (.006, 0)][::-1], 'shell', 44)
    cyl('Dish | feed', d+ax*.01, d+ax*.17, .010, 'steel', 0, 10)
    disc('Dish | horn', d+ax*.17, ax, .030, .03, 'dark steel', .004, 18)
    turn('Strobe', (0, -.62, 1.135), Z, [(0, .050), (.016, .050), (.020, .040), (.055, .036), (.068, .022), (.070, 0)], 'lamp amber', 24)
    for y in (-.25, .15):
        loft('Blade', [[(x, y+c, z) for x, c in ((-.006*k, 0), (0, -.09*k), (.006*k, 0), (0, .10*k))] for z, k in ((1.13, 1), (1.32, .55))], 'graphite', 0)
    # names where they are read: under the nose as it comes over, and on the flanks
    for way, word, h in ((-1, 'L-2', .34), (1, 'STORK', .24)):
        g = Frame.plate(V((-.72, way*3.48, .27 if way < 0 else .24)), V((.72, way*3.48, .27 if way < 0 else .24)), V((1.02, way*2.95, .16)), V((0, way*3.215, .215 if way < 0 else .20)), 1)
        n = V((0, way*.2, -1)).normalized()
        u = X if way < 0 else -X
        v = n.cross(u)
        text3(word, V((0, way*3.215, (.215 if way < 0 else .20)-.002)), u, v, h, 'print', 1.05)
    for s in SIDES:
        text3('STORK', V((s*(1.13+.0023), -1.72, .29-.0020)), s*Y, V((s*.22, 0, .26)), .145, 'print', 1.08)
        text3('STORK', V((s*(1.13+.0023), 1.72, .29-.0020)), s*Y, V((s*.22, 0, .26)), .145, 'print', 1.08)
        # keelsons across the belly, and what is bolted between them
        for y0, y1 in ((-2.90, -1.42), (1.42, 2.90)):
            loft('Keelson', [[(s*x, y, z) for x, z in ((.205, .162), (.215, .162-d), (.245, .162-d), (.255, .162))] for y, d in ((y0, .004), (y0+.07, .038), (y1-.07, .038), (y1, .004))], 'graphite', .004)
            for k in range(6):
                disc('Keelson | bolt', (s*.283, y0+.12+(y1-y0-.24)*k/5, .158), Z, .011, .012, 'steel', 0, 6)
        for y in (-2.16, 2.16):
            box('Belly | cover', (s*.74, y, .154), (.34, .28, .014), 'dark steel', .005)
            for u, w in ((-.14, -.11), (.14, -.11), (-.14, .11), (.14, .11)):
                disc('Belly | screw', (s*.74+u, y+w, .146), Z, .010, .008, 'steel', 0, 6)
            box('Belly | handle', (s*.74, y, .142), (.12, .024, .014), 'ochre', .004)


def snout(fr):
    """What it finds its way down with: an array looking ahead, an eye in each cheek, and a turret under the chin."""
    f = Frame.of(fr['array'])
    f.box('Array | frame', (0, 0, .006), (.435, .178, .012), 'dark steel', .003)
    for i in range(4):
        for j in range(2):
            f.box('Array | tile', ((i-1.5)*.101, (j-.5)*.079, .014), (.094, .072, .006), 'graphite', .002)
    for u in (-.205, .205):
        for v in (-.077, .077):
            f.turn('Array | screw', (u, v, .012), [(0, .006), (.004, .006), (.005, .004), (.005, 0)], 'steel', 6)
    for s in SIDES:
        f = Frame.of(fr['cheek'], s)
        f.box('Cheek | block', (0, 0, .018), (.17, .118, .030), 'dark steel', .006)
        f.turn('Cheek | barrel', (.022, 0, .030), [(0, .050), (.024, .050), (.028, .046), (.028, .040), (.010, .034), (.010, 0)], 'graphite', 32)
        f.turn('Cheek | lens', (.022, 0, .038), [(0, .034), (.006, .024), (.009, 0)], 'lens', 28)
        projector(f, -.053, 0, .032, .042)
        S = lambda *q: V((s*q[0], q[1], q[2]))
        # a ring to lash it by, and a step and a hold for whoever cleans the glass
        n = V((s*.55, -.45, .70)).normalized()
        disc('Lash | boss', S(.725, -3.04, 1.03), V((s*.6, 0, .8)), .034, .014, 'dark steel', .003, 20)
        ring('Lash | ring', S(.742, -3.04, 1.055), V((0, 1, 0)), .026, .006, 'steel', 24, 8)
        roundline('Nose | hold', [S(.30, -3.43, 1.158), S(.30, -3.42, 1.215), S(.30, -3.09, 1.255), S(.30, -3.08, 1.20)], .011, 'graphite', .03)
        for y, z in ((-3.43, 1.160), (-3.08, 1.205)):
            disc('Nose | hold foot', S(.30, y, z), Z, .022, .010, 'graphite', .002, 16)
        # draught pins on the cap's joint
        for x, z in ((.385, .705), (.36, .90)):
            disc('Cap | pin', S(x+.17*(1 if z < .8 else .52), -3.835, z), V((s*.8, -.5, .2)), .011, .010, 'steel', 0, 6)
    c = V((0, -3.63, .195))
    turn('Turret | collar', (0, -3.63, .307), -Z, [(-.16, .150), (.012, .150), (.022, .142), (.022, .120), (.034, .112), (.034, 0)], 'dark steel', 48)
    for k in range(12):
        disc('Turret | bolt', (.131*cos(tau*k/12), -3.63+.131*sin(tau*k/12), .283), Z, .007, .008, 'steel', 0, 6)
    for s in SIDES:
        box('Turret | cheek', (s*.108, -3.63, .230), (.020, .090, .110), 'dark steel', .008)
        disc('Turret | pivot', (s*.121, -3.63, .195), X, .026, .010, 'steel', .003, 20)
    ball = [(-.096*cos(pi*i/14), max(.096*sin(pi*i/14), 0)) for i in range(15)]
    turn('Turret | ball', c, X, ball, 'graphite', 40)
    look = V((0, -.80, -.60))
    side_ = X
    up = side_.cross(look).normalized()
    for u, r_ in ((-.034, .030), (.036, .022)):
        q = c+side_*u+look*.074
        turn('Turret | barrel', q, look, [(0, r_+.007), (.026, r_+.007), (.030, r_+.003), (.030, r_), (.014, r_*.84), (.014, 0)], 'dark steel', 28)
        turn('Turret | lens', q+look*.014, look, [(0, r_*.84), (.004, r_*.6), (.007, 0)], 'lens', 24)
    roundline('Turret | lead', [(.05, -3.47, .262), (.05, -3.51, .232), (.06, -3.56, .242)], .008, 'rubber', .02)


def build():
    mat('tank', 'a7a49b', .0, .52, .05, wear=.35, bump=.2)
    mat('hot steel', '54483f', .95, .38, wear=.7, bump=.15)
    mat('burnt', '1d1a19', .7, .6, wear=.5, bump=.2)
    mat('plume', 'bfe2ff', 0, .4, glow=3)
    mat('cable', '3a3b3d', .8, .45)
    mat('lamp green', '3cff7a', 0, .3, glow=5)
    with section('hoist'):
        fr = blocks()
        keel()
        arms()
        fit(fr)
        winches(fr)
    pod()
    legs()
