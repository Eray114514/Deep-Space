"""What is bolted to the bodywork: doors, lamps, vents, cargo, mast, lift points."""
from form import *
import wheels
from plating import Plating, shade, tone
from body import (A1, AXLE, BELT, C0, C1, D0, D1, DOOR_LOW, DOOR_UP, T1, W0, W1, oct_, pane, seen, wall, _inward)


class Frame:
    """Placement in the plane of a recess or a plate: u right, v up, n out."""

    def __init__(self, o, u, v, n):
        self.o, self.u, self.v, self.n = V(o), V(u).normalized(), V(v).normalized(), V(n).normalized()

    @classmethod
    def of(cls, pocket, s=1):
        f = lambda q: V((s*q.x, q.y, q.z))
        return cls(f(pocket.c-pocket.n*pocket.depth), f(pocket.u), f(pocket.v), f(pocket.n))

    @classmethod
    def plate(cls, a, b, c, at, s=1, up=Z):
        f = lambda q: V((s*q.x, q.y, q.z))
        n = (V(b)-V(a)).cross(V(c)-V(a)).normalized()
        if n.dot(V(at)-V((0, V(at).y, 1.2))) < 0:
            n = -n
        v = (V(up)-n*n.dot(V(up))).normalized()
        return cls(f(V(at)), f(v.cross(n)), f(v), f(n))

    def at(self, u=0, v=0, d=0):
        return self.o+self.u*u+self.v*v+self.n*d

    def turn_(self, roll=0):
        u, v = self.u, self.v
        if roll:
            u, v = u*cos(roll)+v*sin(roll), v*cos(roll)-u*sin(roll)
        if u.cross(v).dot(self.n) < 0:
            u = -u
        return Matrix((u, v, self.n)).transposed().to_quaternion()

    def box(self, name, at, dim, m, b=.003, roll=0):
        return box(name, self.at(*at), dim, m, b, self.turn_(roll))

    def disc(self, name, at, r, t, m, b=.001, n=24):
        return disc(name, self.at(*at), self.n, r, t, m, b, n)

    def turn(self, name, at, prof, m, n=28):
        return turn(name, self.at(*at), self.n, prof, m, n)

    def poly(self, name, pts, d, t, m, b=0):
        return poly(name, [self.at(u, v, d) for u, v in pts], m, b, self.n*t)

    def text(self, body, at, size, m='print', tracking=1.08):
        u = self.u if self.u.cross(self.v).dot(self.n) > 0 else -self.u
        return text3(body, self.at(*at), u, self.v, size, m, tracking, .0003)

    def screw(self, at, r=.006, m='steel'):
        self.turn('Screw', at, [(0, r*1.25), (.0008, r*1.25), (.0008, r), (r*.5, r*.86), (r*.5, r*.45), (r*.2, r*.42), (r*.2, 0)], m, 10)

    def tilt(self, at, angle):
        """A frame at a point here, leaned back by angle about u."""
        v = self.v*cos(angle)+self.n*sin(angle)
        return Frame(self.at(*at), self.u, v, self.n*cos(angle)-self.v*sin(angle))


# ---- doors ------------------------------------------------------------------
HINGE = V((A1.x+.012, 0, 2.435))


def door():
    g = .004
    up = _inward(DOOR_UP, g)
    low0, low1 = DOOR_LOW
    low = _inward([D0, D1, low1, low0], g)
    d0, d1, t1, a1 = up
    low[0], low[1] = d0, d1
    with wheels.part('door'):
        p = Plating('Door', (0, -.8, 1.6), mesh, fold=.012, both=False)
        p.facet('frame', up, 'graphite', 'door', screws=False)
        p.pressed('skin', low, 'shell', 'skin', margin=.055, depth=.012, slope=.02, screws=False)
        q = _inward(DOOR_UP, .058)
        p.hole('frame', 'x', seen('x', q))
        grab = p.pocket('skin field', 'x', oct_(-.30, 1.375, .19, .085, .02), .038, 'graphite', 'seal')
        p.finish()
        pane('door', q)
        f = Frame.of(grab)
        # flush lever in the recess, hinged at its forward end
        f.box('Handle | lever', (.0, .004, .026), (.150, .030, .012), 'dark steel', .004)
        f.box('Handle | hinge', (.078, .004, .018), (.018, .046, .030), 'dark steel', .004)
        f.box('Handle | mark', (-.060, .004, .0325), (.012, .022, .001), 'ochre', 0)
        # return flange and inner skin so the open door is a solid thing
        ring = [d0, d1, t1, a1]
        deep = lambda q, t: [V((v.x-t, v.y, v.z)) for v in q]
        edge = _inward(ring, .012)
        frame('Door | edge', deep(edge, .022), deep(_inward(ring, .075), .022), (-.052, 0, 0), 'graphite', .004)
        frame('Door | weather seal', deep(_inward(ring, .010), .070), deep(_inward(ring, .030), .070), (-.014, 0, 0), 'rubber', .004)
        lo = [d0, d1, low[2], low[3]]
        poly('Door | inner', deep(_inward(lo, .014), .024), 'graphite', .008, (-.060, 0, 0))
        for y in (-1.06, -.34):
            for k in (-.035, .035):
                poly('Hinge | goose neck', [V((x, y+k-.007, z)) for x, z in ((A1.x+.01, 2.31), (A1.x+.034, 2.36), (A1.x+.040, 2.425), (A1.x+.015, 2.452),
                                            (A1.x-.012, 2.44), (A1.x-.005, 2.40), (A1.x-.02, 2.33))], 'dark steel', .002, (0, .014, 0))
            disc('Hinge | pin', (HINGE.x, y, HINGE.z), Y, .009, .10, 'steel', .002, 14)
        side('Door | rub strip', 1, 1.176, [(-1.405, 1.03), (-.145, 1.03), (-.140, 1.062), (-1.412, 1.062)], .014, 'rubber', .004)
    for s in SIDES:
        wheels.place('door', flip=s < 0)
        with section('body'):
            for y in (-1.06, -.34):
                box('Hinge | block', (s*(A1.x-.02), y, 2.438), (.06, .050, .030), 'dark steel', .004)
            f = Frame.plate(D0, D1, DOOR_LOW[1], V((1.20, -.80, 1.30)), s)
    return HINGE


def door_marks(s):
    f = Frame.plate(D0, D1, DOOR_LOW[1], D0.lerp(DOOR_LOW[1], .5), s)
    f = Frame(f.at(0, 0, -.0118), f.u, f.v, f.n)
    way = 1 if f.u.cross(f.v).dot(f.n) > 0 else -1
    f.text('XR-6', (0, .035, .0004), .125, 'stencil', 1.0)
    f.text('ARGALI   SURFACE TRAVERSE VEHICLE', (0, -.052, .0004), .0165, 'stencil', 1.10)


# ---- lamps ------------------------------------------------------------------
def projector(f, u, v, w, h, m='lamp'):
    """One lamp cell: reflector tub, emitter bar and a lens."""
    k = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    outer = [f.at(u+a*w/2, v+b*h/2, .046) for a, b in k]
    inner = [f.at(u+a*w*.30, v+b*h*.24, .012) for a, b in k]
    mesh('Lamp | reflector', outer+inner, [(i, (i+1) % 4, (i+1) % 4+4, i+4) for i in range(4)]+[(4, 5, 6, 7)], 'rod', fix=False)
    f.box('Lamp | emitter', (u, v, .016), (w*.42, h*.26, .006), m, .001)
    fr = lambda s, d: [f.at(u+a*w/2*s, v+b*h/2*s, d) for a, b in k]
    frame('Lamp | bezel', fr(1.12, .046), fr(.99, .046), f.n*.007, 'dark steel', .0012)


def lamps(fr):
    for s in SIDES:
        f = Frame.of(fr['lamp'], s)
        for i in range(3):
            projector(f, (-.185+.150*i)*s*-1*-1 if False else (-.170+.150*i), .004, .118, .092)
        f.box('Lamp | side cell', (.262 if True else 0, .0, .030), (.060, .115, .030), 'dark steel', .004)
        # a thin running light follows the lower lip
        f.poly('Lamp | running light', [(-.305, -.083), (.300, -.083), (.300, -.074), (-.305, -.074)], .050, .010, 'lamp warm')
        for i in range(4):
            f.box('Lamp | heat fin', (.262, -.040+.026*i, .048), (.052, .008, .012), 'graphite', .001)
        rim = [f.at(*seen_uv(f, V((s*p.x, p.y, p.z))), fr['lamp'].depth-.010) for p in fr['lamp'].rim]
        mesh('Lamp | cover', rim, [tuple(range(len(rim)))], 'clear', fix=True)
        # tail cluster
        f = Frame.of(fr['tail'], s)
        for j, (v, m) in enumerate(((.052, 'lamp red'), (.0, 'lamp red'), (-.052, 'lamp amber'))):
            f.box('Tail | tub', (0, v, .012), (.262, .040, .020), 'graphite', .003)
            for i in range(9):
                f.box('Tail | cell', (-.108+.027*i, v, .023), (.0215, .026, .010), m if j != 1 or i < 6 else 'lamp back', .002)
        rim = [f.at(*seen_uv(f, V((s*p.x, p.y, p.z))), fr['tail'].depth-.012) for p in fr['tail'].rim]
        mesh('Tail | cover', rim, [tuple(range(len(rim)))], 'clear', fix=True)
        # side markers and reflectors on the housings
        for y, m in ((-2.74, 'lamp amber'), (2.72, 'lamp red')):
            side('Marker | bezel', s, 1.6745, oct_(y, 1.487, .115, .030, .008), .006, 'graphite', .002)
            side('Marker', s, 1.6785, oct_(y, 1.487, .098, .015, .003), .004, m, .001)
    main, corner = fr['roof']
    f = Frame.of(main)
    for i in range(8):
        projector(f, -.4025+.115*i, 0, .094, .038)
    for s in SIDES:
        f = Frame.of(corner, s)
        projector(f, 0, 0, .115, .036, 'lamp warm')


def seen_uv(f, p):
    d = p-f.o
    return d.dot(f.u), d.dot(f.v)


# ---- openings -----------------------------------------------------------------
def louvres(f, w, h, n, angle=.70, chord=.040, m='graphite', d=.030, across=True):
    """Bent-edge slats across a recess, each with a rolled front lip."""
    for i in range(n):
        v = -h/2+h*(i+.5)/n
        t = f.tilt((0, v, d), angle)
        rows = []
        for u in (-w/2, w/2):
            rows.append([t.at(u, x, y) for x, y in ((-chord/2, -.001), (chord/2-.006, -.001), (chord/2, -.006), (chord/2+.002, -.005),
                                                    (chord/2-.005, .002), (-chord/2, .002))])
        o = loft('Louvre', rows, m)
        shade(o, .8)


def openings(fr):
    f = Frame.of(fr['core'])
    louvres(f, 1.17, .46, 13, .62, .050)
    for u in (-.395, 0, .395):
        f.box('Louvre | stay', (u, 0, .030), (.010, .50, .034), 'graphite', .002)
    f.box('Core', (0, 0, .006), (1.16, .50, .006), 'dark steel', 0)
    for s in SIDES:
        f = Frame.of(fr['vent'], s)
        louvres(f, .185, .47, 7, .62, .074, d=.022)
        # service port: power, coolant and air, with their caps
        f = Frame.of(fr['port'], s)
        f.box('Port | plate', (0, 0, .004), (.49, .17, .008), 'dark steel', .002)
        for u, r, m in ((-.17, .046, 'ochre'), (-.045, .034, 'dark steel'), (.055, .034, 'dark steel')):
            f.turn('Port | collar', (u, .012, .008), [(0, r), (.010, r), (.012, r-.003), (.012, r-.010), (.004, r-.012), (.004, 0)], 'steel', 32)
            f.turn('Port | cap', (u, .012, .010), [(0, r-.012), (.018, r-.012), (.021, r-.015), (.021, 0)], m, 28)
            f.box('Port | cap grip', (u, .012, .034), ((r-.014)*2, .009, .010), m, .002)
        f.box('Port | isolator', (.165, .012, .016), (.085, .075, .018), 'graphite', .004)
        f.box('Port | isolator lever', (.165, .012, .030), (.014, .060, .016), 'ochre', .003)
        for u, t in ((-.17, 'DC 800 V'), (-.045, 'O2'), (.055, 'H2O'), (.165, 'ISOLATE')):
            f.text(t, (u*(1 if f.u.cross(f.v).dot(f.n) > 0 else 1), -.055, .0085), .0125)
        for u in (-.23, .23):
            for v in (-.07, .07):
                f.screw((u, v, .008), .005)


# ---- nose ---------------------------------------------------------------------
def bow(fr):
    f = Frame.of(fr['nose'])
    # winch drum behind a roller fairlead
    cyl('Winch | drum', f.at(-.13, 0, .022), f.at(.13, 0, .022), .044, 'dark steel', .002, 28)
    for i in range(17):
        ring('Winch | line', f.at(-.115+.0144*i, 0, .022), f.u, .047, .0072, 'rope', 28, 6)
    for u in (-.145, .145):
        cyl('Winch | flange', f.at(u-.006, 0, .022), f.at(u+.006, 0, .022), .066, 'graphite', .002, 28)
        f.box('Winch | cheek', (u*1.32, 0, .020), (.05, .14, .06), 'graphite', .005)
    for u in (-.105, .105):
        cyl('Fairlead | roller', f.at(u, -.052, .092), f.at(u, .052, .092), .015, 'steel', .002, 20)
    for v in (-.060, .060):
        cyl('Fairlead | roller', f.at(-.09, v, .080), f.at(.09, v, .080), .013, 'steel', .002, 20)
    # forward sensors either side of it
    for u in (-.235, .235):
        f.box('Sensor | housing', (u, 0, .050), (.105, .110, .060), 'graphite', .006)
        f.turn('Sensor | lens', (u, .018, .080), [(0, .026), (.008, .026), (.010, .023), (.006, .018), (.002, 0)], 'lens', 28)
        f.turn('Sensor | bezel', (u, .018, .080), [(0, .031), (.010, .031), (.012, .029), (.012, .026), (0, .026)], 'dark steel', 28)
        f.disc('Sensor | ranger', (u-.02, -.032, .081), .010, .006, 'lens', .001, 18)
        f.disc('Sensor | ranger', (u+.02, -.032, .081), .010, .006, 'lens', .001, 18)
    hook = V((.0, -3.16, 1.02))
    for s in SIDES:
        y = -3.105+.026
        # forged recovery eyes through the chin plate
        for dx in (-.014,):
            side('Recovery | eye', s, .505, [(y+.04, 1.005), (y-.040, 1.010), (y-.078, 1.030), (y-.092, 1.062), (y-.078, 1.094), (y-.040, 1.114), (y+.04, 1.119)], .028, 'ochre', .006)
            disc('Recovery | bore', (s*.519, y-.048, 1.062), X, .021, .0286, 'seal', 0, 24)
        box('Recovery | foot', (s*.519, y+.002, 1.062), (.085, .016, .150), 'dark steel', .005)
        for x in (-.028, .028):
            for z in (-.055, .055):
                disc('Recovery | bolt', (s*.519+x, y-.012, 1.062+z), Y, .008, .012, 'steel', .002, 6)
    # hood badge and release
    c = V((0, -2.885, 1.4545))
    t = Frame.plate(C0, W0, V((0, -3.04, 1.355)), C0.lerp(V((0, -3.04, 1.355)), .48))
    t = Frame(t.at(), -X, t.v, t.n) if t.n.y < 0 else t
    for s in SIDES:
        t.turn('Hood | latch', (s*.315, -.0, .0004), [(0, .019), (.0012, .019), (.002, .017), (.002, 0)], 'dark steel', 24)
        t.box('Hood | latch slot', (s*.315, 0, .0026), (.024, .0045, .0016), 'seal', 0)
    # two wipers parked along the foot of the screen
    sc = Frame.plate(C0, W0, C1, C0.lerp(C1, .5))
    base = (V((0, C0.y, C0.z))-sc.o).dot(sc.v)
    for s in SIDES:
        p0 = sc.at(s*.10, base+.022, .012)
        p1 = sc.at(s*.72, base+.105, .016)
        beam('Wiper | arm', p0, p0.lerp(p1, .56), .016, .010, 'graphite', .002)
        beam('Wiper | blade', p0.lerp(p1, .14)+sc.v*.012, p1, .009, .016, 'rubber', .002)
        disc('Wiper | pivot', p0, sc.n, .017, .026, 'graphite', .004, 18)


# ---- deck ---------------------------------------------------------------------
def case(c, dim, m='graphite', way=1, label=None):
    """Transit case: moulded shell with corner blocks, ribs, latches and a parting line."""
    w, l, h = dim
    x, y, z = c
    oct_rows = lambda k, zz: [(x+a, y+b, zz) for a, b in oct_(0, 0, w*k, l*k, .03)]
    split = z+h*.68
    o = loft('Case | base', [oct_rows(.955, z), oct_rows(.985, z+.02), oct_rows(1, split-.006)], m, .003)
    o = loft('Case | lid', [oct_rows(1, split+.004), oct_rows(.985, z+h-.022), oct_rows(.95, z+h)], m, .003)
    loft('Case | seal', [oct_rows(.985, split-.008), oct_rows(.985, split+.006)], 'seal')
    for a in (-1, 1):
        for q in (-.30, .30):
            box('Case | rib', (x+a*(w/2-.001), y+q*l, z+h*.34), (.016, .040, h*.60), m, .003)
            box('Case | latch', (x+a*(w/2+.006), y+q*l*.62, split-.012), (.014, .052, .070), 'dark steel', .003)
        box('Case | lid rib', (x+a*w*.28, y, z+h+.001), (.030, l*.80, .010), m, .003)
    box('Case | handle', (x, y+way*(l/2+.012), z+h*.46), (.18, .016, .026), 'rubber', .005)
    for a in (-.10, .10):
        box('Case | handle foot', (x+a, y+way*(l/2+.004), z+h*.46), (.028, .022, .040), 'dark steel', .003)
    if label:
        text3(label, (x, y, z+h+.0006), -X, -Y, .032, 'print', 1.08)


def strap(x, y0, y1, z, drop, w=.042):
    pts = [(y0, z-drop), (y0+.006, z-.01), (y0+.02, z+.004), (y1-.02, z+.004), (y1-.006, z-.01), (y1, z-drop)]
    rows = [[(x+a, y, zz+(.0035 if b else 0)) for a, b in ((-w/2, 0), (w/2, 0), (w/2, 1), (-w/2, 1))] for y, zz in pts]
    shade(loft('Strap', rows, 'webbing'), .7)
    box('Strap | ratchet', (x, y0+.10, z+.018), (.060, .095, .024), 'dark steel', .004)
    box('Strap | ratchet lever', (x, y0+.125, z+.034), (.050, .080, .010), 'steel', .003)


def deck_load(fr):
    z = 2.085-.20
    # ribbed bed liner
    for i in range(11):
        box('Bed | rib', (-.70+.14*i, 1.86, z+.004), (.055, 1.44, .012), 'graphite', .004)
    for s in SIDES:
        x = s*.775
        box('Bed | track', (x, 1.86, z+.115), (.030, 1.40, .040), 'dark steel', .004)
        for i in range(13):
            disc('Bed | track hole', (x-s*.0152, 1.26+.10*i, z+.115), X, .011, .002, 'seal', 0, 14)
    case((-.36, 1.55, z+.012), (.72, .62, .30), 'graphite', -1, 'SAMPLE  04')
    case((.36, 1.55, z+.012), (.66, .62, .26), 'olive', -1, 'EVA')
    case((-.18, 2.24, z+.012), (1.06, .58, .24), 'graphite', 1, 'FIELD  LAB')
    # gas bottles beside the long case, in cradles
    for i, x in enumerate((.50, .67)):
        turn('Bottle', (x, 1.96, z+.10), Y, [(0, .0), (.004, .036), (.03, .070), (.06, .076), (.46, .076), (.50, .062), (.52, .030), (.56, .024), (.565, 0)], 'shell' if i else 'dark steel', 32)
        for y in (2.08, 2.36):
            turn('Bottle | band', (x, y, z+.10), Y, [(-.014, .0765), (-.012, .080), (.012, .080), (.014, .0765)], 'dark steel', 32)
        disc('Bottle | valve', (x, 2.55, z+.10), Y, .020, .05, 'steel', .004, 14)
    for x, y0, y1, h in ((-.58, 1.235, 1.865, .312), (-.16, 1.235, 1.865, .312), (.20, 1.235, 1.865, .272), (.54, 1.235, 1.865, .272), (-.52, 1.945, 2.535, .252), (.16, 1.945, 2.535, .252)):
        strap(x, y0, y1, z+h+.011, .16)
    for s in SIDES:
        # cargo rails: they carry the load net and the after lift points
        pts = [(s*.875, .33, 2.445), (s*.885, .80, 2.30), (s*.885, 2.50, 2.30), (s*.885, 2.70, 2.10)]
        rail(pts, .052, .040)
        for y in (1.05, 1.86, 2.42):
            loft('Rail | post', [[(s*.885+a, y+b, zz) for a, b in ((-.012, -w), (.012, -w), (.012, w), (-.012, w))] for w, zz in ((.050, 2.086), (.026, 2.285))], 'graphite', .003)
            box('Rail | post foot', (s*.885, y, 2.091), (.055, .130, .010), 'graphite', .003)
        # the after lift points stand on the frame, not on the rail: a cast pylon up through it
        y = LIFTS[1][1]
        loft('Lift | pylon', [[(s*.885+a, y+b, zz) for a, b in oct_(0, 0, w, l, .016)] for w, l, zz in
                              ((.150, .250, 2.084), (.150, .250, 2.098), (.090, .170, 2.118), (.078, .150, 2.262), (.092, .172, 2.280), (.092, .172, 2.322))], 'graphite', .004)
        for a in (-.055, .055):
            for b in (-.100, .100):
                disc('Lift | pylon bolt', (s*.885+a, y+b, 2.103), Z, .011, .012, 'steel', .002, 6)
        side('Lift | web', s, .879, [(y-.125, 2.10), (y-.070, 2.24), (y+.070, 2.24), (y+.125, 2.10)], .012, 'graphite', .003)


def rail(pts, w, h, m='graphite', r=.09):
    """Box-section rail bent round its corners."""
    path = []
    P = [V(p) for p in pts]
    for i, p in enumerate(P):
        if i in (0, len(P)-1):
            path.append(p)
            continue
        a, b = P[i-1]-p, P[i+1]-p
        a, b = p+a.normalized()*min(r, a.length*.45), p+b.normalized()*min(r, b.length*.45)
        path += [a*(1-t)**2+p*2*t*(1-t)+b*t*t for t in (0, .25, .5, .75, 1)]
    rows = []
    for i, p in enumerate(path):
        t = (path[min(i+1, len(path)-1)]-path[max(i-1, 0)]).normalized()
        u = X
        v = t.cross(u).normalized()
        if v.z < 0:
            v = -v
        c = .009
        rows.append([p+u*a+v*b for a, b in ((-w/2+c, -h/2), (w/2-c, -h/2), (w/2, -h/2+c), (w/2, h/2-c), (w/2-c, h/2), (-w/2+c, h/2), (-w/2, h/2-c), (-w/2, -h/2+c))])
    o = loft('Rail', rows, m)
    shade(o, .75)


LIFTS = [(.845, -1.02, 2.565), (.885, 2.18, 2.322)]


def lifts():
    """Four eyes the hoist's lines clip to, over the frame, painted to be found."""
    for s in SIDES:
        for x, y, z in LIFTS:
            box('Lift | pad', (s*x, y, z-.004), (.075, .150, .014), 'dark steel', .004)
            side('Lift | eye', s, x-.011, [(y-.052, z), (y-.030, z+.058), (y-.014, z+.072), (y+.014, z+.072), (y+.030, z+.058), (y+.052, z)], .022, 'ochre', .004)
            disc('Lift | bore', (s*x, y, z+.040), X, .0165, .0226, 'seal', 0, 20)
            for b in (-.060, .060):
                disc('Lift | bolt', (s*x, y+b, z+.006), Z, .008, .012, 'steel', .002, 6)


def roof_kit():
    # flush hatch furniture
    for s in SIDES:
        disc('Hatch | latch', (s*.30, -.95, 2.589), Z, .024, .004, 'dark steel', .001, 24)
        box('Hatch | latch slot', (s*.30, -.95, 2.592), (.030, .006, .002), 'seal', 0)
        # grab rails along the roof edge
        rail_pts = [(s*.70, -.92, 2.588), (s*.70, -.90, 2.632), (s*.70, -.12, 2.632), (s*.70, -.10, 2.588)]
        roundline('Roof | grab rail', rail_pts, .0115, 'graphite', .03)
        for y in (-.915, -.51, -.105):
            box('Roof | rail foot', (s*.70, y, 2.592), (.040, .055, .010), 'graphite', .003)
        cyl('Roof | rail stay', (s*.70, -.51, 2.59), (s*.70, -.51, 2.63), .009, 'graphite', 0, 12)
    box('Hatch | hinge', (0, -.405, 2.594), (.40, .030, .016), 'dark steel', .004)
    # lidar puck on a cast foot
    turn('Lidar | foot', (0, -1.335, 2.586), Z, [(0, .088), (.008, .088), (.020, .066), (.030, .062), (.030, 0)], 'graphite', 40)
    turn('Lidar | window', (0, -1.335, 2.616), Z, [(0, .060), (.004, .0615), (.052, .0615), (.056, .060)], 'lens', 48)
    turn('Lidar | cap', (0, -1.335, 2.672), Z, [(0, .062), (.006, .064), (.016, .060), (.022, .048), (.024, 0)], 'graphite', 48)
    for j in range(16):
        a = tau*j/16
        box('Lidar | fin', (.052*cos(a), -1.335+.052*sin(a), 2.694), (.016, .003, .008), 'graphite', 0, (0, 0, a))
    # satellite link: flat array on a low pedestal, and two whips
    turn('Link | pedestal', (-.36, -.02, 2.588), Z, [(0, .070), (.010, .070), (.018, .050), (.040, .046), (.040, 0)], 'graphite', 32)
    with group('Link | array', (-.36, -.02, 2.655), (rad(-14), 0, rad(8))):
        loft('Link | plate', [[(a, b, z) for a, b in oct_(0, 0, w, w, .05)] for w, z in ((.30, -.018), (.33, -.006), (.33, .010), (.318, .016))], 'shell', .002)
        for i in range(4):
            box('Link | back rib', (-.105+.07*i, 0, -.022), (.008, .25, .014), 'graphite', .001)
    for s in SIDES:
        x, y = s*.80, .335
        cyl('Whip | base', (x, y, 2.40), (x, y, 2.475), .020, 'graphite', .003, 20)
        cyl('Whip | spring', (x, y, 2.475), (x, y, 2.56), .011, 'dark steel', 0, 12)
        for i in range(9):
            ring('Whip | coil', (x, y, 2.48+.009*i), Z, .0125, .003, 'dark steel', 16, 5)
        # tied down to the rail, clear of the hoist when it hangs under one
        a, b, c, d = V((x, y, 2.555)), V((x, y+.06, 3.02)), V((s*.87, y+.95, 3.10)), V((s*.885, 1.90, 2.352))
        roundline('Whip', [a*(1-t)**3+b*3*t*(1-t)**2+c*3*t*t*(1-t)+d*t**3 for t in [k/26 for k in range(27)]], .0042, 'rubber', .004)
        box('Whip | clip', (s*.885, 1.90, 2.338), (.062, .022, .040), 'graphite', .004)


def mast():
    """Survey mast, folded down along the port rail and pinned."""
    x = -.79
    base = V((x, .86, 2.17))
    box('Mast | bracket', base+V((0, 0, -.045)), (.12, .16, .09), 'graphite', .008)
    disc('Mast | trunnion', base, X, .040, .15, 'dark steel', .004, 28)
    tip = V((x, 2.36, 2.37))
    cyl('Mast | tube', base, base.lerp(tip, .62), .026, 'shell', .002, 24)
    cyl('Mast | inner', base.lerp(tip, .60), tip, .019, 'dark steel', .002, 24)
    for t in (.10, .60):
        d = (tip-base).normalized()
        turn('Mast | collar', base.lerp(tip, t), d, [(-.02, .026), (-.018, .034), (.018, .034), (.02, .026)], 'dark steel', 24)
    c = tip+V((0, .06, .01))
    box('Mast | head', c, (.22, .11, .10), 'graphite', .010)
    for a in (-.065, .065):
        turn('Mast | eye', c+V((a, .052, 0)), Y, [(0, .034), (.022, .034), (.026, .031), (.020, .026), (.012, 0)], 'dark steel', 28)
        turn('Mast | eye glass', c+V((a, .058, 0)), Y, [(0, .026), (.010, .022), (.013, 0)], 'lens', 24)


# ---- tail ---------------------------------------------------------------------
def stern(fr):
    b = Frame.of(fr['bustle'])
    louvres(Frame(b.at(0, 0, -.004), b.u, b.v, b.n), .77, .17, 6, .5, .034, 'dark steel', d=.012)
    f = Frame.of(fr['gate'])
    f.box('Gate | panel', (0, 0, .012), (.96, .34, .016), 'graphite', .005)
    f.box('Gate | field', (0, .0, .021), (.50, .20, .003), 'shell', .001)
    f.text('ARGALI', (0, .026, .0235), .085, 'stencil', 1.06)
    f.text('HALCYON  EXPEDITION   /   XR-6', (0, -.052, .0235), .0165, 'stencil', 1.12)
    for u in (-.37, .37):
        f.box('Gate | hatch', (u, .0, .024), (.19, .27, .012), 'graphite', .004)
        for v in (-.11, .11):
            for a in (-.075, .075):
                f.screw((u+a, v, .030), .006)
    louvres(Frame(f.at(-.37, .02, .022), f.u, f.v, f.n), .13, .15, 6, .8, .024, d=.008)
    f.turn('Gate | umbilical', (.37, .025, .030), [(0, .058), (.012, .058), (.016, .054), (.016, .044), (.008, .042), (.008, 0)], 'steel', 40)
    f.turn('Gate | umbilical cap', (.37, .025, .038), [(0, .040), (.016, .040), (.020, .036), (.020, 0)], 'ochre', 36)
    f.box('Gate | cap grip', (.37, .025, .062), (.070, .012, .014), 'ochre', .003)
    f.text('PWR / DATA', (.37, -.075, .0305), .0125)
    # grab bar above, tow bar and pintle below
    roundline('Tail | grab bar', [(-.46, 3.03, 1.715), (-.46, 3.095, 1.690), (.46, 3.095, 1.690), (.46, 3.03, 1.715)], .0135, 'graphite', .035)
    for x in (-.46, 0, .46):
        box('Tail | grab foot', (x, 3.040, 1.712), (.050, .030, .040), 'graphite', .004)
    cyl('Tail | grab stay', (0, 3.04, 1.71), (0, 3.09, 1.692), .010, 'graphite', 0, 12)
    loft('Tow | beam', [[(x, y, z) for y, z in ((2.90, 1.075), (3.00, 1.055), (3.085, 1.070), (3.095, 1.10), (3.095, 1.175), (3.04, 1.19), (2.90, 1.19))]
                        for x in (-.72, .72)], 'graphite', .008)
    box('Tow | plate', (0, 3.102, 1.125), (.20, .020, .110), 'dark steel', .004)
    for x in (-.08, .08):
        for z in (1.09, 1.16):
            disc('Tow | bolt', (x, 3.116, z), Y, .009, .012, 'steel', .002, 6)
    cyl('Tow | shank', (0, 3.10, 1.125), (0, 3.17, 1.125), .026, 'dark steel', .003, 20)
    turn('Tow | jaw', (0, 3.215, 1.125), X, [(-.022, .020), (-.022, .046), (-.016, .052), (.016, .052), (.022, .046), (.022, .020)], 'dark steel', 28)
    box('Tow | latch', (0, 3.225, 1.180), (.030, .060, .020), 'ochre', .004)
    for s in SIDES:
        side('Tow | eye', s, .560, [(3.05, 1.085), (3.130, 1.090), (3.165, 1.110), (3.172, 1.13), (3.165, 1.150), (3.130, 1.170), (3.05, 1.175)], .030, 'ochre', .005)
        disc('Tow | eye bore', (s*.575, 3.130, 1.130), X, .019, .0306, 'seal', 0, 20)
        # climbing rungs up the port quarter, flap behind each housing
        nose('Flap', 3.022, [(s*1.19, 1.15), (s*1.655, 1.15), (s*1.640, .80), (s*1.20, .80)], .010, 'rubber', .003)
        box('Flap | clamp', (s*1.42, 3.022, 1.145), (.45, .026, .030), 'graphite', .003)
        nose('Flap', -1.545, [(s*1.22, 1.09), (s*1.655, 1.09), (s*1.640, .86), (s*1.23, .86)], .010, 'rubber', .003)
        box('Flap | clamp', (s*1.435, -1.545, 1.085), (.42, .026, .030), 'graphite', .003)
    for i in range(3):
        z = 1.33+.24*i
    for z, y in ((1.79, 3.00), (1.98, 2.86)):
        roundline('Tail | rung', [(-1.0, y-.03, z+.01), (-1.0, y+.045, z+.055), (-.74, y+.045, z+.055), (-.74, y-.03, z+.01)], .0105, 'graphite', .025)


# ---- along the housings --------------------------------------------------------
def lockers():
    for s in SIDES:
        for y0, y1 in ((.40, 1.40), (1.52, 2.66)):
            c = (y0+y1)/2
            z = 1.565+(c-.29)/(2.76-.29)*.035
            for d in (-.30, .30):
                box('Locker | latch', (s*1.548, c+d*(y1-y0), z+.004), (.042, .070, .010), 'dark steel', .003, (0, 0, 0))
                box('Locker | latch lever', (s*1.548, c+d*(y1-y0), z+.011), (.024, .052, .007), 'graphite', .002)
                box('Locker | hinge', (s*1.262, c+d*(y1-y0), z+.005), (.022, .090, .012), 'dark steel', .004)
        # slip-proof tread on the lids: they are what one stands on to reach the deck
        for y0, y1 in ((.58, 1.22), (1.74, 2.44)):
            n, lie = int((y1-y0)/.034), .035/(2.76-.29)
            top = lambda y: 1.565+(y-.29)*lie
            # (a pad of one dark colour with bars on it: bars on the paint itself break up into scratches from afar)
            y = (y0+y1)/2
            box('Locker | tread pad', (s*1.405, y, top(y)+.0012), (.205, y1-y0+.050, .0036), 'deck', .0012, (atan2(lie, 1), 0, 0))
            for i in range(n+1):
                y = y0+(y1-y0)*i/n
                box('Locker | tread bar', (s*1.405, y, top(y)+.0040), (.17, .010, .004), 'deck', .001)
        # perforated walkway on the front housing, mirror cameras on the shoulder
        box('Housing | tread pad', (s*1.40, -2.20, 1.5702), (.225, .535, .0036), 'deck', .0012)
        for i in range(13):
            box('Housing | tread bar', (s*1.40, -2.44+.040*i, 1.5735), (.19, .012, .005), 'deck', .001)
        a = V((s*1.10, -1.93, 1.74))
        beam('Mirror | arm', V((s*1.09, -1.90, 1.75)), V((s*1.31, -2.00, 1.83)), .026, .036, 'graphite', .006)
        with group('Mirror', V((s*1.36, -2.03, 1.845)), (0, 0, s*rad(-12))):
            loft('Mirror | pod', [[(x, y, z) for x, z in oct_(0, 0, w, h, .02)] for w, h, y in ((.07, .05, -.085), (.12, .085, -.04), (.13, .095, .045), (.12, .085, .055))], 'graphite', .003)
            turn('Mirror | lens', (0, .056, 0), Y, [(0, .026), (.004, .026), (.006, .022), (.003, .018), (.001, 0)], 'lens', 24)
        f = Frame.plate(V((1.675, 0, 1.5)), V((1.675, 1, 1.5)), V((1.675, 0, 1.4)), V((1.6755, .62, 1.522)), s)
        f.text('HALCYON  VII', (0, 0, .0004), .028, 'stencil', 1.10)
        f = Frame.plate(V((1.675, 0, 1.5)), V((1.675, 1, 1.5)), V((1.675, 0, 1.4)), V((1.6755, -2.02, 1.494)), s)
        f.text('XR-6 / 04', (0, 0, .0004), .026, 'stencil', 1.08)


def tread_plate():
    """Raised studs on the sill step."""
    for s in SIDES:
        n = 27
        for i in range(n):
            for j, x in enumerate((1.17, 1.25, 1.33, 1.41)):
                y = -1.40+1.32*(i+.5*(j % 2))/n
                box('Step | cleat', (s*x, y, .9065+.0), (.046, .010, .006), 'deck', .0015, (0, 0, rad(38 if (i+j) % 2 else -38)))


def build(fr):
    mat('rope', '6d6a60', 0, .85, wear=.6, bump=.3)
    mat('olive', '55564a', 0, .62, wear=.5, bump=.2)
    mat('webbing', 'a8662a', 0, .85, wear=.4, bump=.3)
    from palette import clear
    mat('clear', 'dfe8ee', 0, .04)
    clear(M['clear'], (.94, .96, .97))
    door()
    for s in SIDES:
        with wheels.part('door marks '+('R' if s < 0 else 'L')):
            door_marks(s)
        wheels.place('door marks '+('R' if s < 0 else 'L'))
    with section('body'):
        lamps(fr)
        openings(fr)
        bow(fr)
        deck_load(fr)
        lifts()
        roof_kit()
        mast()
        stern(fr)
        lockers()
        tread_plate()
