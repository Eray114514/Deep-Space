"""Inside the cab: dash, roll cage, linings and bulkhead round the crew stations.

The instruments, yoke, consoles and seats come from their own modules in lean
form; this one makes them sit in the faceted glasshouse of body.py.
"""
from form import *
import form
from plating import Plating, shade
from body import W0, A0, W1, A1, D0, D1, T1, C1, E1, DOOR_LOW, wall, oct_
from fittings import Frame, louvres
import wheels

DASH = lambda y: 1.50+(y+2.60)*.09          # one plane from the foot of the glass


def finishes():
    mat('stitch', 'b98a4e', .02, .64)
    mat('weave', '34383a', 0, .86)
    mat('trim', '1d1f21', 0, .72, wear=.25, bump=.28)
    mat('liner', '6f6c65', 0, .80, wear=.2, bump=.30)
    mat('panel', '4b4d4f', .2, .55, .05, wear=.3, bump=.15)
    mat('cage', '26292c', .3, .42, .15, wear=.3, bump=.1)
    mat('screen', '0c1c22', 0, .25, glow=.5)
    mat('strip', 'e8f1f5', 0, .4, glow=1.6)


def tube(name, pts, r, m='cage', bend=.09, n=18):
    """Round bar with real bends, for the cage and the grab handles."""
    path = []
    pts = [V(p) for p in pts]
    for i, o in enumerate(pts):
        if i in (0, len(pts)-1):
            path.append(o)
            continue
        a, b = pts[i-1]-o, pts[i+1]-o
        a, b = o+a.normalized()*min(a.length*.45, bend), o+b.normalized()*min(b.length*.45, bend)
        path += [a.lerp(o, t).lerp(o.lerp(b, t), t) for t in (0, .125, .25, .375, .5, .625, .75, .875, 1)]
    t0 = (path[1]-path[0]).normalized()
    side_ = t0.orthogonal().normalized()
    rows = []
    for i, p in enumerate(path):
        t = (path[min(i+1, len(path)-1)]-path[max(i-1, 0)]).normalized()
        side_ = (side_-t*side_.dot(t)).normalized()
        up = t.cross(side_)
        rows.append([p+side_*r*cos(tau*k/n)+up*r*sin(tau*k/n) for k in range(n)])
    o = loft(name, rows, m, 0, True)
    return o


def cage():
    """The structure the glass hangs on: two hoops tied fore and aft."""
    for s in SIDES:
        S = lambda *p: V((s*p[0], p[1], p[2]))
        rear = [S(1.045, -.13, .99), S(1.115, -.13, 1.55), S(.850, -.13, 2.335), S(0, -.13, 2.345)]
        fore = [S(1.138, -1.525, 1.50), S(.868, -1.268, 2.325), S(.67, -1.63, 2.335), S(0, -1.63, 2.335)]
        tube('Cage | main hoop', rear, .024)
        tube('Cage | screen hoop', fore, .021, bend=.07)
        tube('Cage | roof rail', [S(.860, -1.22, 2.332), S(.845, -.14, 2.332)], .021)
        for q, d in ((S(.863, -1.19, 2.332), Y), (S(.846, -.20, 2.332), Y)):
            turn('Cage | sleeve', q, d, [(-.035, .0215), (-.033, .0285), (.033, .0285), (.035, .0215)], 'panel', 40)
        # foam where a helmet can reach it
        a, b = S(.8595, -1.05, 2.332), S(.8495, -.36, 2.332)
        turn('Cage | pad', a, b-a, [(0, .021), (.004, .037), (.012, .041), ((b-a).length-.012, .041), ((b-a).length-.004, .037), ((b-a).length, .021)], 'trim', 30)
        for k in range(5):
            q = a.lerp(b, .08+.21*k)
            turn('Cage | strap', q, b-a, [(-.008, .0408), (-.008, .0424), (.008, .0424), (.008, .0408)], 'cage', 30)
        # window pillars, boxed in on the inside
        for p, q, w in ((W0, W1, .070), (A0, A1, .080), (D0, A1, .078)):
            mid = V((0, -.95, 1.95))
            a, b = V((s*p.x, p.y, p.z)), V((s*q.x, q.y, q.z))
            d = (b-a).normalized()
            n = mid-(a+b)/2
            n = (n-d*n.dot(d)).normalized()
            u = d.cross(n)
            rows = []
            for c in (a+d*-.02, b+d*.03):
                rows.append([c+n*h+u*k*w/2 for h, k in ((.026, -1.0), (.050, -.80), (.060, -.45), (.060, .45), (.050, .80), (.026, 1.0))])
            loft('Pillar | cover', rows, 'panel', .003)
            # a pad let into it where a head would meet it, held at its ends
            long = (b-a).length
            for t0, t1, kw, m, hs in ((.075, .925, .64, 'seal', (.0585, .0606)), (.080, .920, .60, 'leather', (.0590, .0650, .0672))):
                rows = []
                for i, h in enumerate(hs):
                    by = (0, 0, .0045)[i]
                    e0, e1, ew = t0*long+by, t1*long-by, w/2*kw-by
                    r = .010
                    rows.append([a+d*(e0 if q[0] < 0 else e1)+d*(r-r*cos(q[2]))*(1 if q[0] < 0 else -1)+n*h+u*q[1]*(ew-r+r*sin(q[2])) for q in
                                 [(-1, k1, g) for k1, gs in ((-1, (rad(90), rad(45), 0)), (1, (0, rad(45), rad(90)))) for g in gs]+
                                 [(1, k1, g) for k1, gs in ((1, (rad(90), rad(45), 0)), (-1, (0, rad(45), rad(90)))) for g in gs]])
                shade(loft('Pillar | pad', rows, m), .5)
            for k in SIDES:
                count = int(long*.80/.0075)
                for i in range(count):
                    c = a+d*(long*(.10+.80*(i+.5)/count))+n*.0674+u*k*(w/2*.60-.0085)
                    beam('Pillar | stitch', c-d*.0024, c+d*.0024, .0008, .0009, 'stitch', 0)
            for t in (.035, .965):
                disc('Pillar | cap', a+d*long*t+n*.0605, n, .0085, .003, 'cage', .0009, 24)
        # grab handle on the pillar the driver climbs in by
        a, b = S(1.077, -1.467, 1.685), S(.958, -1.354, 2.050)
        n = (V((0, -.95, 1.9))-(a+b)/2)
        d = (b-a).normalized()
        n = (n-d*n.dot(d)).normalized()
        tube('Grab | bar', [a+n*.012, a+n*.062+d*.03, b+n*.062-d*.03, b+n*.012], .0125, 'cage', .03, 10)
        turn('Grab | grip', a+n*.062+d*.07, d, [(0, .0125), (.002, .017), ((b-a).length-.142, .017), ((b-a).length-.140, .0125)], 'rubber', 14)
        for q in (a, b):
            turn('Grab | clamp', q-n*.004, d, [(-.012, .020), (-.012, .031), (.012, .031), (.012, .020)], 'dark steel', 40)


def dash():
    p = Plating('Dash', (0, -2.1, 1.2), mesh, fold=.010, bed='seal')
    top = [V((x, y, DASH(y))) for x, y in ((0, -2.60), (.84, -2.60), (1.12, -1.985), (1.13, -1.80), (0, -1.80))]
    p.facet('top', top, 'trim', 'top', screws=False)
    slot = p.pocket('top', 'z', [(.10, -2.535), (.60, -2.535), (.60, -2.485), (.10, -2.485)], .03, 'trim', 'seal', up=(0, 1, 0))
    p.cut('top', (.135, 0, 0), (1, 0, 0), lambda c: True)
    p.finish()
    for s in SIDES:
        f = Frame.of(slot, s)
        for i in range(10):
            f.box('Defrost | vane', (-.225+.05*i, 0, .020), (.004, .046, .016), 'panel', 0)
    # a tray with a soft bed on either side of the glareshield, where things are put down
    for s in SIDES:
        with group('Dash | tray', V((s*.905, -1.985, DASH(-1.985)+.002)), (atan2(.09, 1), 0, 0)):
            w, l = .30, .30
            loft('Tray | rim', [[(x, y, z) for x, y in rect(w+2*e, l+2*e, .030+e, 0, 0, 5)] for e, z in ((.010, -.004), (.010, .005), (.006, .009), (.001, .009), (-.002, .004), (-.002, -.004))], 'cage', loop=True)
            loft('Tray | bed', [[(x, y, z) for x, y in rect(w, l, .030, 0, 0, 5)] for z in (-.003, .0015)], 'rubber')
            for i in range(15):
                box('Tray | rib', (0, -.126+.018*i, .0026), (w-(.034 if abs(i-7) < 6.5 else .056), .0055, .0034), 'rubber', .001)
    # the padded roll across the front of the dash
    prof = [(-1.805, 1.560), (-1.790, 1.576), (-1.745, 1.585), (-1.690, 1.582), (-1.635, 1.565), (-1.597, 1.535), (-1.580, 1.495),
            (-1.582, 1.452), (-1.602, 1.418), (-1.640, 1.400), (-1.805, 1.392)]
    xs = [-1.135, -1.125, -1.10, -.72, -.24, .24, .72, 1.10, 1.125, 1.135]
    c = V((0, -1.71, 1.49))
    rows = []
    for x in xs:
        k = {1.135: .90, 1.125: .97}.get(abs(x), 1)
        rows.append([(x, c.y+(y-c.y)*k, c.z+(z-c.z)*k) for y, z in prof])
    o = loft('Dash | roll', rows, 'leather')
    shade(o, 1.0)
    # the hide is let in as lengths: a valley where two meet, a row of thread to either side
    from instruments import smooth
    for x in (-.735, -.135, .135, .735):
        run = smooth(prof, 4)
        run = [q for q in run if q[1] > 1.425 and q[0] > -1.80]
        run.sort(key=lambda q: atan2(q[1]-c.z, q[0]-c.y))
        wire('Dash | valley', [V((x, y, z)) for y, z in run], .0011, 'seal', res=1)
        for k in (-.0075, .0075):
            for (y0, z0), (y1, z1) in zip(run, run[1:]):
                a, b = V((x+k, y0, z0)), V((x+k, y1, z1))
                m = max(1, round((b-a).length/.0077))
                for i in range(m):
                    beam('Dash | stitch', a.lerp(b, (i+.16)/m), a.lerp(b, (i+.84)/m), .0010, .0011, 'stitch', 0)
    for a, b in ((-1.10, -.135), (.135, 1.10)):
        for z, y in ((1.4365, -1.5905), (1.5510, -1.6135)):
            n = 128
            for i in range(n):
                x = a+(b-a)*(i+.5)/n
                box('Dash | stitch', (x, y, z), (.0052, .0011, .0011), 'stitch', 0)
    # fascia below: vents, a data rail and the access panels
    p = Plating('Fascia', (0, -2.1, 1.2), mesh, fold=.008, bed='seal')
    a, b = [V((0, -1.640, 1.405)), V((1.13, -1.640, 1.405))], [V((0, -1.735, 1.09)), V((1.10, -1.735, 1.09))]
    p.facet('face', [a[0], a[1], b[1], b[0]], 'panel', 'face')
    p.facet('kick', [b[0], b[1], V((1.10, -1.86, .985)), V((0, -1.86, .985))], 'trim', 'kick', screws=False)
    vents = [p.pocket('face', 'y', oct_(x, 1.345, .165, .072, .016), .045, 'panel', 'seal') for x in (.245, .905)]
    p.cut('face', (.80, 0, 0), (1, 0, 0))
    p.cut('face', (.35, 0, 0), (1, 0, 0))
    p.cut('face', (0, 0, 1.285), (0, 0, 1))
    p.finish(pitch=.22, screw=.0042)
    for s in SIDES:
        for v in vents:
            f = Frame.of(v, s)
            for i in range(5):
                f.box('Vent | vane', (0, -.026+.013*i, .030), (.150, .003, .022), 'cage', 0)
            f.box('Vent | tab', (0, 0, .043), (.020, .009, .010), 'steel', .001)
        for x in (.150, 1.115):
            pass
        side('Footwell | wall', s, .80, [(-1.62, .985), (-1.62, 1.40), (-1.86, 1.40), (-1.86, .985)], .3, 'trim', .01)
        # the intercom's speaker and the sockets under it, on the post the door hangs from
        with group('Post panel', V((s*1.030, -1.5237, 1.250)), (atan2(.09, .63), 0, 0)):
            box('Post | plate', (0, .002, 0), (.212, .010, .330), 'panel', .003)
            for i in SIDES:
                for z in (-.146, .146):
                    turn('Post | screw', (i*.090, .007, z), Y, [(-.001, .0050), (.0012, .0050), (.0018, .0042), (.0018, .0022), (.0006, .0020), (.0006, 0)], 'steel', 14)
            turn('Post | speaker', (0, .006, .060), Y, [(0, .074), (.0045, .072), (.0060, .068), (.0060, .063), (-.0010, .061), (-.0010, 0)], 'seal', 48)
            for i in range(-6, 7):
                h = .0092*i
                box('Post | grille', (0, .0082, .060+h), (2*(.0615**2-h*h)**.5, .0026, .0040), 'cage', .0008)
            for i, word in ((-1, '28 V'), (1, 'DATA')):
                turn('Post | socket', (i*.046, .006, -.082), Y, [(0, .0235), (.004, .0225), (.013, .0215), (.0148, .0195), (.0148, 0)], 'rubber', 28)
                box('Post | tether', (i*.046, .0085, -.0545), (.007, .003, .014), 'rubber', .001)
                text3(word, V((i*.046, .0072, -.121)), -X, Z, .0105, 'print', 1.1)
        # fuse box and a tray the size of a tablet on the passenger's side
    f = Frame.plate(V((.36, -1.640, 1.27)), V((.79, -1.640, 1.27)), V((.79, -1.72, 1.10)), V((.36, -1.72, 1.10)), 1)


def quilted(cx, cy, w, d):
    """A pad of the roof: foam under cloth, piped round its edge and stitched all the way round."""
    box('Headliner | pad', (cx, cy, 2.378), (w, d, .034), 'liner', .014)
    e = .004
    roundline('Headliner | piping', [(cx+a*(w/2-e), cy+b*(d/2-e), 2.3685) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))], .0034, 'trim', .014, True)
    z, g, pitch = 2.3607, .021, .0072
    for q in SIDES:
        for i in range(int((d-2*g)/pitch)):
            box('Headliner | stitch', (cx+q*(w/2-g), cy-d/2+g+((d-2*g)%pitch+pitch)/2+pitch*i, z), (.0009, .0047, .0011), 'stitch', 0)
        for i in range(int((w-2*g)/pitch)):
            box('Headliner | stitch', (cx-w/2+g+((w-2*g)%pitch+pitch)/2+pitch*i, cy+q*(d/2-g), z), (.0047, .0009, .0011), 'stitch', 0)


def header():
    """Boxed rail along the top of the windscreen and its corners: the roof ends in it, and the glass is let into it."""
    path = [((0, -1.744), (0, 1)), ((.716, -1.744), (-.645, 1)), ((.906, -1.322), (-1, .216))]
    hem = [(-.004, 2.420), (-.004, 2.374), (.012, 2.352), (.052, 2.345), (.072, 2.356), (.078, 2.376), (.078, 2.392), (.060, 2.420)]
    for s in SIDES:
        shade(loft('Header | rail', [[V((s*(x+u*a), y+u*b, z)) for u, z in hem] for (x, y), (a, b) in path], 'panel'), .5)
        loft('Header | seal', [[V((s*(x+u*a), y+u*b, z)) for u, z in ((-.006, 2.378), (-.006, 2.366), (.003, 2.358), (.010, 2.362), (.008, 2.378))] for (x, y), (a, b) in path], 'seal')
        for x in (.12, .36, .60):
            screw((s*x, -1.708, 2.3452), -Z, .006)
        # the visor, folded up against the pad
        box('Visor | board', (s*.40, -1.585, 2.350), (.42, .135, .014), 'trim', .006)
        cyl('Visor | rod', (s*.17, -1.655, 2.349), (s*.63, -1.655, 2.349), .0052, 'steel', 0, 12)
        for x in (.175, .625):
            box('Visor | clip', (s*x, -1.655, 2.356), (.022, .024, .024), 'cage', .004)


def overhead_tray():
    """Between the front seats: switches ahead, then air and reading lamps."""
    box('Roof | tray', (0, -1.115, 2.372), (.400, .62, .050), 'cage', .014)
    box('Roof | bezel', (0, -.960, 2.344), (.350, .270, .018), 'panel', .007)
    box('Roof | seam', (0, -1.128, 2.3465), (.372, .003, .002), 'seal', 0)
    for s in SIDES:
        c = V((s*.095, -1.030, 2.336))
        turn('Air | bezel', c, -Z, [(-.004, .040), (.004, .046), (.012, .044), (.013, .037), (.004, .034), (-.004, .034)], 'cage', 36)
        disc('Air | throat', c+Z*.001, Z, .035, .004, 'seal', 0, 32)
        for k in range(5):
            y = (k-2)*.0135
            box('Air | vane', c+V((0, y, -.005)), (2*sqrt(.034**2-y*y), .0024, .012), 'panel', 0, (.5, 0, 0))
        c = V((s*.095, -.895, 2.336))
        turn('Reading lamp | bezel', c, -Z, [(-.004, .024), (.004, .030), (.010, .028), (.011, .021), (.002, .018), (-.004, .018)], 'dark steel', 32)
        disc('Reading lamp', c+Z*-.002, Z, .0185, .004, 'strip', 0, 28)
        screw((s*.158, -.845, 2.3345), -Z, .005)
        screw((s*.158, -1.075, 2.3345), -Z, .005)
    for k in range(9):
        box('Roof | microphone', (-.020+.005*k, -.962, 2.3345), (.0022, .020, .002), 'seal', 0)


def linings():
    """Roof, bulkhead, sills and floor."""
    p = Plating('Headliner', (0, -.8, 2.9), mesh, fold=.010, bed='seal')
    p.facet('field', [V((x, y, 2.388)) for x, y in ((0, -1.685), (.69, -1.685), (.880, -1.255), (.880, -.045), (0, -.045))], 'liner', 'field', screws=False)
    p.finish()
    # cross members of the roof, with quilted pads held between them
    for y in (-1.215, -.785, -.425):
        box('Headliner | rib', (0, y, 2.374), (1.72, .036, .030), 'cage', .008)
    for s in SIDES:
        for y0, y1 in ((-1.185, -.815), (-.755, -.455), (-.395, -.125)):
            for x, w in ((.405, .330), (.742, .170)):
                quilted(s*x, (y0+y1)/2, w, y1-y0)
        quilted(s*.43, -1.385, .44, .245)
    p = Plating('Bulkhead', (0, .6, 1.7), mesh, fold=.010, bed='seal')
    at = lambda x, z: V((x, -.055, z))
    p.facet('upper', [at(0, 1.60), at(wall(1.60)-.055, 1.60), at(.880, 2.400), at(0, 2.400)], 'panel', 'upper')
    p.cut('upper', (0, 0, 2.235), (0, 0, 1))
    p.hatch('upper', 'y', oct_(0, 1.905, .44, .52, .04), 'panel')
    p.facet('lower', [at(0, .985), at(1.10, .985), at(wall(1.60)-.055, 1.60), at(0, 1.60)], 'panel', 'lower')
    for x in (.29,):
        p.cut('lower', (x, 0, 0), (1, 0, 0))
    p.hatch('lower', 'y', oct_(.66, 1.30, .62, .46, .05), 'panel')
    p.finish(pitch=.26, screw=.0045)
    for s in SIDES:
        S = lambda *q: V((s*q[0], q[1], q[2]))
        # head-high pad, quilted, one either side
        for j in range(3):
            z, h = 1.728+.187*j, .172
            x0, x1 = .262, wall(z+h/2)-.128
            loft('Bulkhead | tray', [[S(x0-.012+d, y, z-h/2-.004+d), S(wall(z-h/2)-.116-d, y, z-h/2-.004+d), S(x1+.012-d, y, z+h/2+.004-d), S(x0-.012+d, y, z+h/2+.004-d)] for y, d in ((-.058, 0), (-.070, 0), (-.074, .004))], 'cage', .003)
            loft('Bulkhead | pad', [[S(x0+d, y, z-h/2+d), S(wall(z-h/2)-.128-d, y, z-h/2+d), S(x1-d, y, z+h/2-d), S(x0+d, y, z+h/2-d)] for y, d in ((-.072, .002), (-.088, .002), (-.098, .009), (-.102, .022))], 'weave', .006)
            for i in range(int((x1-x0-.05)/.0076)):
                box('Bulkhead | stitch', S(x0+.028+.0076*i, -.1015, z+h/2-.034), (.0052, .0011, .0011), 'stitch', 0)
        # return air along the top
        for i in range(17):
            box('Bulkhead | air slot', S(.150+.036*i, -.0572, 2.300), (.022, .004, .060), 'seal', .001)
        box('Bulkhead | cove', S(.440, -.066, 2.378), (.880, .046, .040), 'cage', .010)
        # locker latches and hinges
        for z in (1.18, 1.42):
            box('Locker | hinge', S(.985, -.066, z), (.040, .020, .060), 'cage', .004)
            cyl('Locker | pin', S(.985, -.080, z-.034), S(.985, -.080, z+.034), .0065, 'steel', 0, 10)
        box('Locker | latch bed', S(.385, -.064, 1.30), (.048, .014, .110), 'cage', .004)
        box('Locker | latch', S(.385, -.080, 1.302), (.026, .018, .080), 'ochre', .004)
        text3('CREW  STOWAGE   %d' % (1 if s < 0 else 2), S(.66, -.0585, 1.475), X, Z, .017, 'print', 1.1)
        for z in (1.725, 2.085):
            box('Kit locker | hinge', S(.236, -.064, z), (.030, .018, .070), 'cage', .004)
        text3('MASS  LIMIT  25 KG', S(.66, -.0585, 1.448), X, Z, .010, 'print', 1.1)
        # sills with a scuff plate, and the seat rail deck
        loft('Sill', [[(s*x, y, z) for x, z in ((.93, .985), (.955, 1.075), (.985, 1.105), (1.105, 1.105), (1.125, 1.085), (1.125, .985))]
                      for y in (-1.545, -.075)], 'panel', .006)
        box('Sill | scuff', S(1.045, -.81, 1.107), (.080, 1.30, .006), 'dark steel', .002)
        for k in range(9):
            box('Sill | grip', S(1.045, -1.38+.1425*k, 1.111), (.064, .085, .004), 'rubber', .0015)
        # floor: a tray with moulded ribs
        box('Floor | tray', S(.535, -.80, .990), (.80, 1.50, .012), 'trim', .004)
        for k in range(13):
            box('Floor | rib', S(.475, -1.585+.030*k, .998), (.60, .012, .006), 'rubber', .002)
        for k in range(4):
            screw(S(.900, -1.45+.42*k, .997), Z, .008)
        # strip light between the pads over each seat, and the pillar speaker
        box('Roof | light bed', S(.614, -.66, 2.366), (.052, 1.06, .030), 'cage', .006)
        box('Roof | light', S(.614, -.66, 2.350), (.026, 1.00, .006), 'strip', .002)
        box('Speaker', S(.985, -.105, 1.70), (.11, .040, .16), 'cage', .010)
        for k in range(6):
            box('Speaker | slot', S(.985, -.126, 1.650+.020*k), (.080, .002, .008), 'seal', 0)
        # looms along the hoop
        tube('Loom', [S(1.020, -.100, 1.02), S(1.085, -.100, 1.52), S(.90, -.100, 2.09), S(.70, -.100, 2.30)], .010, 'rubber', .05, 8)
    # the emergency kit behind the middle: latch, mark, and the plate that shuts the roof off from here
    box('Kit locker | latch bed', (0, -.063, 1.735), (.150, .014, .044), 'cage', .004)
    box('Kit locker | latch', (0, -.078, 1.737), (.110, .018, .024), 'ochre', .004)
    for d in ((.150, .046), (.046, .150)):
        box('Kit locker | cross', (0, -.0592, 1.975), (d[0], .003, d[1]), 'print', .0006)
    text3('MEDICAL   /   OXYGEN', (0, -.0585, 1.850), X, Z, .020, 'print', 1.1)
    poly('Bulkhead | closeout', [(-.89, -.040, 2.37), (.89, -.040, 2.37), (.89, -.040, 2.485), (.745, -.040, 2.572), (-.745, -.040, 2.572), (-.89, -.040, 2.485)], 'cage', .002, (0, .012, 0))
    # the pan everything stands on, the toe board and the firewall: no daylight past the pedals
    box('Floor | pan', (0, -.79, .974), (2.20, 1.68, .014), 'trim', .003)
    side('Footwell | toe board', 1, -1.10, [(-1.590, .968), (-1.590, .984), (-1.868, 1.172), (-1.880, 1.160)], 2.20, 'trim', .003)
    side('Footwell | firewall', 1, -1.10, [(-1.866, 1.150), (-1.866, 1.430), (-1.882, 1.430), (-1.882, 1.150)], 2.20, 'trim', .003)
    for k in range(5):
        box('Footwell | tread', (-.477, -1.655-.040*k, 1.034+.0271*k), (.42, .014, .008), 'rubber', .002, (rad(-34), 0, 0))
    # bottle and tool roll between the seats
    with group('Suppression bottle', (0, -.165, 1.085), (0, 0, rad(90))):
        import bridge
        bridge.extinguisher()
    box('Roof | conduit', (0, -.42, 2.358), (.10, .70, .044), 'cage', .008)


def door_card():
    """Fixed to the door, so it swings up with it. Starboard, facing in."""
    lo0, lo1 = DOOR_LOW
    n = (D1-D0).cross(lo1-D0).normalized()
    n = n if n.x < 0 else -n
    v = (D0-lo0).normalized()
    v = (v-Y*v.y).normalized()
    with wheels.part('door'):
        o = V((D0.x, -.80, D0.z))+n*.084-v*.27
        f = Frame(o, Y, v, n)
        f.poly('Card | base', [(-.66, -.245), (.66, -.245), (.69, .225), (-.69, .225)], 0, .012, 'panel', b=.006)
        f.poly('Card | pad', [(-.62, .035), (.63, .035), (.645, .195), (-.645, .195)], .012, .020, 'leather', b=.012)
        f.poly('Card | rest', [(-.30, -.045), (.42, -.045), (.42, .025), (-.30, .025)], .012, .070, 'leather', b=.016)
        f.poly('Card | pocket', [(-.52, -.215), (.52, -.215), (.52, -.095), (-.52, -.095)], .012, .046, 'trim', b=.010)
        f.poly('Card | pocket mouth', [(-.50, -.0955), (.50, -.0955), (.50, -.0945), (-.50, -.0945)], .018, .034, 'seal')
        for i in range(160):
            f.box('Card | stitch', (-.604+.0077*i, .050, .0325), (.0053, .0011, .0011), 'stitch', 0)
        f.box('Card | latch well', (-.44, -.010, .013), (.150, .070, .006), 'seal', .003)
        f.box('Card | latch', (-.44, -.010, .024), (.120, .026, .012), 'ochre', .004)
        f.text('PULL', (-.44, -.055, .0125), .014, 'print')
        for u in (-.63, 0, .63):
            for w in (-.215,):
                f.screw((u, w, .013), .006)


def accents():
    """One accent colour in and out."""
    for k in ('sun', 'clay', 'enamel', 'webbing'):
        M[k].node_tree.nodes.get('Principled BSDF')
    for k in ('sun', 'clay', 'enamel'):
        mat(k, 'b9762a', .0, .45, .1)
    mat('webbing', 'a8662a', 0, .85, wear=.4, bump=.3)


def build():
    finishes()
    form.LEAN = True
    import instruments, bridge, auxiliary, occupant
    instruments.clean_stock()
    instruments.clean_stock = lambda: None
    accents()
    with section('cabin'):
        dash()
        cage()
        linings()
        instruments.instruments()
        bridge.display()
        box('Radio | housing', (0, -1.674, 1.560), (.232, .259, .300), 'panel', .018)
        auxiliary.stack()
        bridge.console()
        bridge.yoke()
        bridge.pedals(-1)
        bridge.footrest()
        header()
        overhead_tray()
        auxiliary.overhead()
    occupant.install()
    door_card()
    form.LEAN = False
