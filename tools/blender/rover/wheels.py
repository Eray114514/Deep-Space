"""Airless wheels, wishbones and struts.

Each moving piece is its own part, drawn for the starboard side at an axle at
y = 0. The game turns the wheel, lifts the knuckle and aims the links.
"""
from form import *
from plating import shade, tone
from body import AXLE, WHEEL, oct_

TRACK = 1.42
HALF = .225
# suspension points (x, y, z) at static height; the knuckle carries the outer ones
LOW_IN, LOW_OUT = V((.50, 0, .655)), V((1.135, 0, .475))
UP_IN, UP_OUT = V((.64, 0, .985)), V((1.115, 0, .845))
TOP, FOOT = V((.905, 0, 1.415)), V((1.015, 0, .545))
PARTS = {}


@contextmanager
def part(label):
    import form
    # a second module may add to a piece the first one drew
    col = PARTS.get(label) or bpy.data.collections.new(label)
    PARTS[label] = col
    old, form.COL = form.COL, col
    yield col
    form.COL = old


def place(label, loc=(0, 0, 0), rot=(0, 0, 0), flip=False):
    o = bpy.data.objects.new(label+' at', None)
    o.instance_type, o.instance_collection = 'COLLECTION', PARTS[label]
    o.location, o.rotation_euler = loc, rot
    if flip:
        o.scale.x = -1
    SC.collection.objects.link(o)
    return o


def spin(x, r, a):
    return V((x, r*cos(a), r*sin(a)))


# ---- tyre ------------------------------------------------------------------
def band(x):
    """Radius of the tread band under the blocks: a flat crown, rolled shoulders."""
    a = abs(x)/HALF
    return WHEEL-.030-.010*a*a-.045*max(0, a-.80)**2/.04


def lug(outline, pitch, n, height, lean=.10):
    """One tread block repeated round the band. outline: (x, arc length)."""
    vs, fs = [], []
    k = len(outline)
    cx, cs = sum(p[0] for p in outline)/k, sum(p[1] for p in outline)/k
    for j in range(n):
        a0 = tau*j/n+pitch
        first = len(vs)
        for shrink_, h in ((1.0, -.004), (.97, height*.72), (.90, height*.94), (.80, height)):
            for x, s in outline:
                x, s = cx+(x-cx)*shrink_, cs+(s-cs)*shrink_
                vs.append(spin(x, band(x)+h, a0+s/WHEEL))
        for r in range(3):
            fs += [(first+r*k+i, first+r*k+(i+1) % k, first+(r+1)*k+(i+1) % k, first+(r+1)*k+i) for i in range(k)]
        fs.append(tuple(first+3*k+i for i in range(k)))
    o = mesh('Tread', vs, fs, 'tread')
    shade(o, .75)
    return o


def tyre():
    xs = [-HALF, -HALF*.94, -HALF*.82, -HALF*.5, 0, HALF*.5, HALF*.82, HALF*.94, HALF]
    prof = [(x, band(x)) for x in xs]+[(HALF*.985, band(HALF)-.022), (HALF*.90, band(HALF)-.034), (-HALF*.90, band(HALF)-.034), (-HALF*.985, band(HALF)-.022)]
    turn('Tyre | shear band', (0, 0, 0), X, prof, 'tread', 96)
    # centre blocks: interlocked chevrons; shoulder blocks: open and blunt
    n = 34
    p = tau*WHEEL/n
    for s in SIDES:
        off = 0 if s < 0 else pi/n
        lug([(s*x, y*p) for x, y in ((.006, -.02), (.070, .16), (.088, .13), (.088, .56), (.070, .62), (.006, .42))], off, n, .030)
        lug([(s*x, y*p) for x, y in ((.102, .19), (.158, .30), (.158, .78), (.146, .82), (.102, .68))], off, n, .029)
        shoulder(s, off+.64/WHEEL*p, n, p)


def shoulder(s, a0, n, p):
    """Outer blocks wrap over the shoulder and die out down the side wall."""
    prof = [(.168, .5895, .026), (.196, .5875, .026), (.2145, .5795, .025), (.2235, .5660, .018), (.2245, .5520, .010), (.2215, .5400, .003)]
    half = [.29, .29, .28, .25, .20, .14]
    vs, fs = [], []
    for j in range(n):
        a = a0+tau*j/n
        first = len(vs)
        for i, ((x, r, h), w) in enumerate(zip(prof, half)):
            i0, i1 = max(0, i-1), min(len(prof)-1, i+1)
            tx, tr = prof[i1][0]-prof[i0][0], prof[i1][1]-prof[i0][1]
            k = sqrt(tx*tx+tr*tr)
            nx, nr = -tr/k, tx/k
            for d, up in ((-1, -.004), (-.90, h*.80), (-.78, h), (.78, h), (.90, h*.80), (1, -.004)):
                vs.append(spin(s*(x+nx*up), r+nr*up, a+d*w*p/WHEEL))
        m = len(prof)
        fs += [(first+i*6+q, first+i*6+q+1, first+(i+1)*6+q+1, first+(i+1)*6+q) for i in range(m-1) for q in range(5)]
        fs += [tuple(first+q for q in range(6)), tuple(first+(m-1)*6+q for q in reversed(range(6)))]
    shade(mesh('Tread | shoulder', vs, fs, 'tread'), .7)


def web():
    """The elastic part: thin plates in pairs between the band and the rim."""
    n, r0, r1, w = 24, .345, .553, .165
    vs, fs = [], []
    for j in range(n):
        for lean in (-1, 1):
            rows = []
            for i in range(7):
                t = i/6
                bow = .020*sin(pi*t)*lean
                a = tau*(j+.5*lean*(t-.5)*.92)/n+bow/(r0+(r1-r0)*t)
                r = r0+(r1-r0)*t
                th = (.0150-.0035*sin(pi*t))/r/2       # thick enough for its edge to read as a rib
                x = w-.010*sin(pi*t)
                rows.append([spin(-x, r, a-th), spin(x, r, a-th), spin(x, r, a+th), spin(-x, r, a+th)])
            first = len(vs)
            vs += [p for r in rows for p in r]
            fs += [(first+4*q+i, first+4*q+(i+1) % 4, first+4*q+(i+1) % 4+4, first+4*q+i+4) for q in range(6) for i in range(4)]
    o = mesh('Tyre | web', vs, fs, 'web')
    shade(o, .6)
    turn('Tyre | inner band', (0, 0, 0), X, [(-.185, .556), (-.185, .545), (.185, .545), (.185, .556)], 'web', 72)


def rim():
    turn('Rim | barrel', (0, 0, 0), X, [(-.178, .348), (-.178, .322), (-.160, .306), (.060, .300), (.135, .306), (.165, .318), (.176, .322), (.180, .327),
                                        (.180, .343), (.176, .348)], 'rim', 72)
    # clamp ring with its bolts: the web is bonded to it
    turn('Rim | clamp ring', (0, 0, 0), X, [(.166, .345), (.186, .343), (.189, .340), (.189, .322), (.186, .319), (.160, .316)], 'dark steel', 72)
    for j in range(20):
        a = tau*(j+.5)/20
        disc('Rim | bolt', spin(.1905, .3315, a), X, .0062, .008, 'steel', .0014, 6)
    # wheel disc: six forged arms with pockets between them
    k = 6
    dish = lambda r: .118-.034*max(0, min(1, (r-.10)/.20))**1.5
    for j in range(k):
        a0 = tau*j/k
        vs, fs = [], []
        half = pi/k
        rows = []
        for i in range(9):
            r = .098+(.308-.098)*i/8
            t = i/8
            w = .040+.012*(1-t)**2+.030*max(0, t-.72)/.28
            d = w/r
            x = dish(r)
            rows.append([spin(x-.036, r, a0-d), spin(x-.010, r, a0-d), spin(x, r, a0-d*.80), spin(x-.006, r, a0-d*.45), spin(x-.012, r, a0-d*.36),
                         spin(x-.012, r, a0+d*.36), spin(x-.006, r, a0+d*.45), spin(x, r, a0+d*.80), spin(x-.010, r, a0+d), spin(x-.036, r, a0+d)])
        o = loft('Rim | arm', rows, 'rim')
        shade(o, .7)
        # window between the arms
        rib = []
        for q in range(7):
            a = a0+half+(q/6-.5)*2*(half-.21)
            rib.append(a)
        for q in range(6):
            pass
    turn('Rim | well', (0, 0, 0), X, [(.030, .305), (.028, .10), (.020, .10), (.020, .305)], 'seal', 48)
    # hub reduction gear, stands inside the plane of the tyre
    turn('Hub', (0, 0, 0), X, [(.02, .112), (.098, .112), (.112, .104), (.116, .100), (.118, .082), (.128, .078), (.150, .074), (.156, .068),
                               (.157, .048), (.150, .045), (.150, .0)], 'dark steel', 48)
    for j in range(12):
        a = tau*(j+.5)/12
        disc('Hub | nut', spin(.121, .0915, a), X, .0072, .014, 'steel', .0016, 6)
    turn('Hub | cap', (0, 0, 0), X, [(.150, .0445), (.156, .042), (.158, .036), (.158, .0)], 'ochre', 36)
    disc('Hub | drain', spin(.158, .024, .6), X, .006, .005, 'steel', .001, 6)
    disc('Hub | centre', (.158, 0, 0), X, .011, .006, 'dark steel', .0015, 6)
    # tyre pressure is not a thing here: a strain sender sits on one arm instead
    box('Hub | sender', spin(.108, .215, tau/12+.52), (.012, .034, .020), 'seal', .003, (tau/12+.52, 0, 0))


# ---- links -----------------------------------------------------------------
def bar(name, a, b, s0, s1, m='graphite', up=Z, sharp=.18):
    """Forged link of octagonal section: (width, height) at either end."""
    a, b = V(a), V(b)
    d = (b-a).normalized()
    w = d.cross(V(up)).normalized()
    h = w.cross(d)
    rows = []
    for p, (x, y) in ((a, s0), (b, s1)):
        x, y, c = x/2, y/2, min(x, y)*sharp
        rows.append([p+w*i+h*j for i, j in ((-x+c, -y), (x-c, -y), (x, -y+c), (x, y-c), (x-c, y), (-x+c, y), (-x, y-c), (-x, -y+c))])
    o = loft(name, rows, m)
    shade(o, .75)
    return o


def bush(name, c, d, r, w, m='dark steel'):
    turn(name, c, d, [(-w/2, r*.62), (-w/2, r*.96), (-w/2+.004, r), (w/2-.004, r), (w/2, r*.96), (w/2, r*.62)], m, 24)
    turn(name+' | rubber', c, d, [(-w/2-.003, r*.36), (-w/2-.003, r*.64), (w/2+.003, r*.64), (w/2+.003, r*.36)], 'rubber', 20)
    disc(name+' | pin', c, d, r*.36, w+.014, 'steel', .002, 12)
    disc(name+' | nut', c, d, r*.30, w+.030, 'steel', .002, 6)


def wishbone(label, inner, outer, spread, w, h):
    with part(label):
        for s in SIDES:
            root = inner+V((0, s*spread, 0))
            tip = outer+V((-.030, s*.024, 0))
            bush('Link | bush', root, Y, h*.72, .058)
            bar('Link | leg', root+(tip-root)*.055, tip, (w*.72, h*.95), (w, h*.80))
            for t in (.30, .52):
                p = root+(tip-root)*t
                d = (tip-root).normalized()
                n = d.cross(V((0, 0, 1))).normalized().cross(d)
                turn('Link | eye', p+n*h*.46, n, [(0, .016), (.003, .0155), (.003, .011), (-.006, .0105), (-.006, 0)], 'dark steel', 16)
        web_a, web_b = inner.lerp(outer, .62), inner.lerp(outer, .80)
        half = lambda t: spread*(1-t)+.024*t
        poly('Link | gusset', [web_a+V((0, -half(.62), 0)), web_a+V((0, half(.62), 0)), web_b+V((0, half(.80), 0)), web_b+V((0, -half(.80), 0))],
             'graphite', .003, (0, 0, h*.35))
        turn('Link | ball', outer+V((0, 0, -h*.55)), Z, [(0, .020), (.004, .034), (h*.85, .036), (h*1.0, .032), (h*1.12, .024), (h*1.3, .020)], 'dark steel', 24)
        turn('Link | boot', outer+V((0, 0, h*.48)), Z, [(0, .031), (.010, .036), (.016, .027), (.024, .031), (.032, .022), (.040, .021)], 'rubber', 20)


def knuckle():
    """Upright, hub motor and brake: goes up and down with the wheel, does not turn."""
    c = V((TRACK, 0, WHEEL))
    with part('knuckle'):
        turn('Motor', c, X, [(-.052, .285), (-.070, .292), (-.150, .292), (-.168, .280), (-.176, .262), (-.196, .250), (-.200, .238), (-.200, .150),
                             (-.216, .142), (-.224, .128), (-.224, 0)], 'dark steel', 56)
        for j in range(30):                                     # cooling fins on its rim
            a = tau*j/30
            if .36 < (a/tau) % .5 < .42:
                continue
            bar('Motor | fin', c+spin(-.160, .286, a), c+spin(-.078, .290, a), (.006, .020), (.006, .020), 'dark steel', spin(0, 1, a), .1)
        for j in range(10):
            a = tau*(j+.5)/10
            disc('Motor | bolt', c+spin(-.200, .222, a), X, .0075, .012, 'steel', .0015, 6)
        # upright: runs from ball joint to ball joint past the motor's back plate
        lo, up = LOW_OUT+V((0, 0, .030)), UP_OUT+V((0, 0, -.030))
        mid = V((c.x-.235, 0, WHEEL))
        for a, b, s0, s1 in ((lo, mid+V((0, 0, -.06)), (.070, .060), (.150, .060)), (mid+V((0, 0, -.06)), mid+V((0, 0, .08)), (.150, .060), (.140, .058)),
                             (mid+V((0, 0, .08)), up, (.140, .058), (.062, .052))):
            bar('Upright', a, b, s0, s1, 'graphite', X)
        turn('Upright | boss', mid, X, [(-.034, 0), (-.034, .040), (-.030, .044), (.03, .062)], 'dark steel', 28)
        for s in SIDES:
            bar('Upright | rib', mid+V((.012, s*.05, 0)), c+V((-.205, s*.155, .06)), (.030, .040), (.022, .030), 'graphite')
        # steering arm and brake caliper
        bar('Steering arm', mid+V((0, -.04, .05)), V((1.135, -.235, .70)), (.050, .040), (.036, .030), 'graphite')
        turn('Steering arm | joint', V((1.135, -.235, .672)), Z, [(0, .018), (.004, .024), (.050, .024), (.054, .018)], 'dark steel', 20)
        roundline('Motor | phase cable', [c+V((-.205, .06, .165)), c+V((-.30, .075, .25)), c+V((-.395, .06, .36)), c+V((-.52, .05, .45))], .0125, 'ochre', .06)
        roundline('Motor | sensor cable', [c+V((-.205, .10, .14)), c+V((-.31, .115, .23)), c+V((-.40, .09, .36)), c+V((-.52, .08, .46))], .0065, 'rubber', .06)
        for q in (.0, 1.):
            box('Motor | cable gland', c+V((-.207, .06+.04*q, .165-.025*q)), (.030, .040, .034), 'dark steel', .004)


def strut():
    axis = (FOOT-TOP).normalized()
    length = (FOOT-TOP).length
    with part('strut-barrel'):
        L = length*.56
        turn('Strut | barrel', TOP, axis, [(-.02, .030), (.02, .052), (.03, .056), (.06, .056), (.066, .050), (L-.05, .050), (L-.044, .056), (L-.006, .056),
                                           (L, .050), (L, .030)], 'graphite', 32)
        for i in range(5):
            turn('Strut | cooling ring', TOP+axis*(.12+.030*i), axis, [(-.004, .050), (-.003, .060), (.003, .060), (.004, .050)], 'graphite', 32)
        turn('Strut | band', TOP+axis*(L-.085), axis, [(-.008, .0503), (-.008, .0512), (.008, .0512), (.008, .0503)], 'ochre', 32)
        bush('Strut | eye', TOP, Y, .040, .064)
        side_ = axis.cross(Y).normalized()
        a = TOP+axis*.10-side_*.085
        turn('Strut | reservoir', a, axis, [(0, .010), (.004, .026), (.012, .030), (.20, .030), (.208, .026), (.212, .008)], 'dark steel', 24)
        for q in (.05, .16):
            turn('Strut | clamp', a+axis*q, axis, [(-.008, .0302), (-.008, .034), (.008, .034), (.008, .0302)], 'steel', 24)
            box('Strut | clamp foot', a+axis*q+side_*.045, (.030, .022, .016), 'steel', .003, aim(axis))
    with part('strut-rod'):
        turn('Strut | rod', FOOT, -axis, [(.03, .020), (.05, .026), (length*.80, .026), (length*.80, 0)], 'rod', 32)
        turn('Strut | foot', FOOT, -axis, [(-.03, .024), (-.026, .034), (.050, .038), (.060, .034), (.074, .034), (.078, .026)], 'dark steel', 28)
        turn('Strut | gaiter', FOOT-axis*.075, -axis, [(z, r) for i in range(5) for z, r in ((.0+.013*i, .034), (.0065+.013*i, .044))]+[(.066, .032), (.066, .026)], 'rubber', 28)
        bush('Strut | lower eye', FOOT, Y, .036, .060)


def rod():
    with part('tie-rod'):
        a, b = V((.62, -.235, .78)), V((1.135, -.235, .70))
        bar('Tie rod', a.lerp(b, .10), a.lerp(b, .90), (.030, .030), (.030, .030), 'dark steel', Z, .3)
        for p, t in ((a, .10), (b, .90)):
            q = a.lerp(b, t)
            turn('Tie rod | end', p, Z, [(-.018, .014), (-.016, .024), (.016, .024), (.018, .014)], 'steel', 20)
            bar('Tie rod | neck', p.lerp(q, .4), q, (.020, .020), (.026, .026), 'steel', Z, .3)


def mounts():
    """What the links are bolted to: cast brackets on the keel and the well."""
    with section('body'):
        for s in SIDES:
            for y in AXLE:
                for t in SIDES:
                    for p, spread in ((LOW_IN, .205), (UP_IN, .165)):
                        for k in (-1, 1):
                            q = V((s*p.x, y+t*spread+k*.040, p.z))
                            up = p is UP_IN
                            pts = [(s*(p.x-.10), -.05), (s*(p.x+.0), -.045), (s*(p.x+.042), 0), (s*(p.x), .045), (s*(p.x-.10), .06)]
                            nose('Mount | cheek', q.y-.006, [(x, p.z+z) for x, z in pts], .012, 'graphite', .002)
                # strut tower: a cast horn off the well wall
                loft('Mount | tower', [[(s*x, y+d, z) for d, z in ((-w, 1.36-.0), (w, 1.36), (w*.8, 1.455), (-w*.8, 1.455))]
                                       for x, w in ((.80, .12), (.862, .066))], 'graphite', .004)
                for k in (-1, 1):
                    side('Mount | tower ear', s, .858, [(y+k*.043-.006, 1.37), (y+k*.043+.006, 1.37), (y+k*.043+.006, 1.45), (y+k*.043-.006, 1.45)], .085, 'graphite', .002)
                side('Mount | slot', s, .8405, oct_(y, .985, .43, .15, .03), .003, 'seal')
                o_, i_ = oct_(y, .985, .49, .21, .04), oct_(y, .985, .43, .15, .03)
                frame('Mount | slot collar', [(s*.838, a, b) for a, b in o_], [(s*.838, a, b) for a, b in i_], (s*.014, 0, 0), 'graphite', .003)
                box('Mount | cable clip', (s*.90, y+.05, 1.075), (.10, .03, .03), 'graphite', .004)


def build():
    mat('web', '232425', 0, .62, wear=.5, bump=.2)
    with part('wheel'):
        tyre()
        web()
        rim()
    wishbone('arm-low', LOW_IN, LOW_OUT, .205, .062, .052)
    wishbone('arm-up', UP_IN, UP_OUT, .165, .048, .042)
    knuckle()
    strut()
    rod()
    mounts()
    for i, y in enumerate(AXLE):
        for s in SIDES:
            place('wheel', (s*TRACK, y, WHEEL), (.3*i+s, 0, 0 if s > 0 else pi))
            for label in ('arm-low', 'arm-up', 'knuckle', 'strut-barrel', 'strut-rod')+(('tie-rod',) if i != 1 else ()):
                place(label, (0, y, 0), flip=s < 0)
