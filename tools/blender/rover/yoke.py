"""Yoke in the tilted control plane, in millimetres."""
from instruments import *

def spline(controls,steps=3):
    a=[V(k) if len(k)<5 else k for k in controls]
    out=[]
    for j in range(len(a)-1):
        for i in range(steps):
            t=i/steps
            out.append(tuple(.5*(2*b+(c-k)*t+(2*k-5*b+4*c-e)*t*t+(3*(b-c)+e-k)*t*t*t)
                for k,b,c,e in zip(a[max(j-1,0)],a[j],a[j+1],a[min(len(a)-1,j+2)])))
    return out+[a[-1]]

# ---- what the hands hold ----

STATIONS = [(136,-93,-6,8,9.5),(147,-90,-4,14.5,17.5),(163,-79,-1,18.6,21.8),
    (176,-56,2,20.6,23.6),(181,-28,6,19.8,22.8),(182,5,9.5,18.2,22.4),
    (182,28,11,19.4,23.2),(178.5,46,10,21.4,25.0),(174.5,58,9,21.0,24.4),       # and it ends round and full, as a thumb does
    (171,67.5,8.2,18.8,21.8),(168.4,74.8,7.6,14.6,16.8),(166.8,79.2,7.2,8.8,10.2),(166.1,81.2,7.0,2.2,2.6)]

def grip(s):
    path = spline(STATIONS, 3)
    def hand(i, a, off=0):
        i = min(len(path)-1.001, max(0, i)); j = int(i)
        x, z, d, r, h = (a1+(b1-a1)*(i-j) for a1, b1 in zip(path[j], path[j+1]))
        return p(s*(x+(r+off)*sin(a)), z, d+(h+off)*cos(a))
    # hide in front and behind, and where the palm closes round it a panel of something with more hold
    n = 32
    shade(loft('Glove | grip core', [[hand(j, i*tau/n) for i in range(n)] for j in range(len(path))], 'leather'), 1.2)
    a0, a1 = .30*pi, .82*pi
    for j0, j1 in ((7, 29),):
        rows = []
        for j in range(j0*2, j1*2+1):
            t = (j/2-j0)/(j1-j0)
            ease = min(1, 6*t, 6*(1-t))**.5 if 0 < t < 1 else 0
            lo, hi = a0+.30*(1-ease), a1-.30*(1-ease)
            row = [hand(j/2, lo+(hi-lo)*k/10, .75*min(1, 4*k/10, 4*(1-k/10))**.5*ease+.02) for k in range(11)]
            rows.append(row+[hand(j/2, lo+(hi-lo)*k/10, -1.2) for k in range(10, -1, -1)])
        shade(loft('Palm | panel', rows, 'suede'), 1.2)
    # two seams run down the front of it, each a valley with a row of thread to either side
    for k in (-1, 1):
        wire('Leather | valley', [hand(i/2, .60*k, -.10) for i in range(8, 62)], .00062, 'seal', res=1)
        for side_ in (-1, 1):
            at = .60*k+side_*.105
            for i in range(14, 118):
                a = hand(i/4, at, .10); b = hand((i+1)/4, at, .10)
                wire('Hand stitch', [a.lerp(b, .14), a.lerp(b, .5)+(b-a).cross(X).normalized()*.00012, a.lerp(b, .80)], .00036, 'stitch', res=1)

# ---- what carries it ----

HUB = smooth([(0,46),(30,45.4),(53,40),(65,24),(64,4),(54,-20),(38,-43),(20,-56),(0,-59),(-20,-56),(-38,-43),(-54,-20),(-64,4),(-65,24),(-53,40),(-30,45.4)], 6)

def crown(u, v):
    """How high the cap stands at a place on it."""
    a = atan2(v, u)
    far = min(HUB, key=lambda q: abs(remainder_(atan2(q[1], q[0])-a)))
    f = min(1, sqrt(u*u+v*v)/sqrt(far[0]**2+far[1]**2))
    return 43.2-8.4*f**2.6

def remainder_(a):
    return (a+pi) % tau-pi

def spoke(s):
    # one casting from the hub out to the foot of the grip, waisted in the middle
    line = spline([(26,-36,-14,15,10),(44,-60,-10,11.5,8.6),(70,-81,-6,8.6,7.2),(100,-92,-5,7.6,6.8),(126,-95,-5,7.8,7.0),(142,-92,-5,8.4,8.4)], 4)
    rows = []
    for j, (x, z, d, r, h) in enumerate(line):
        b, c = line[max(0, j-1)], line[min(len(line)-1, j+1)]
        dx, dz = c[0]-b[0], c[1]-b[1]
        l = sqrt(dx*dx+dz*dz)
        nx, nz = -dz/l, dx/l
        ring_ = []
        for i in range(24):
            a = tau*i/24
            u, w = cos(a), sin(a)
            u, w = abs(u)**.72*(1 if u >= 0 else -1), abs(w)**.72*(1 if w >= 0 else -1)
            ring_.append(p(s*(x+nx*u*r), z+nz*u*r, d+w*h))
        rows.append(ring_)
    shade(loft('Spoke | casting', rows, 'magnesium'), .7)
    # a flush inlay along the face, let into it with a gap round it
    strip = [(x, z, d+h*.985, -(c[1]-b[1]), c[0]-b[0], r) for (x, z, d, r, h), b, c in zip(line[5:18], line[4:17], line[6:19])]
    for k, m, up in ((.60, 'seal', .05), (.50, 'case', .34)):
        rim = []
        for q in (1, -1):
            for x, z, d, nx, nz, r in (strip if q > 0 else strip[::-1]):
                l = sqrt(nx*nx+nz*nz)
                rim.append(p(s*(x+q*nx/l*r*k), z+q*nz/l*r*k, d+up))
        half = len(rim)//2
        mesh('Spoke | inlay', rim, [(i, i+1, len(rim)-2-i, len(rim)-1-i) for i in range(half-1)], m)
    # the collar the hide ends under
    x, z, d, r, h = STATIONS[0]
    c, e = p(s*(x-2), z-.6, d+.6), p(s*(x+8), z+2.2, d+1.2)
    v = (e-c).normalized()
    for t, r1, w, m in ((.000, 10.6, 5.2, 'potting'), (-.0036, 9.9, 1.5, 'plate')):
        disc('Grip | collar', c+v*t, v, r1*.001, w*.001, m, .0009, 40)
    fastener(s*48, -63.5, -.6, 1.9)

POD = [(73,28),(70,8),(76,-10),(94,-19),(120,-20),(143,-15),(155,0),(157,22),(150,42),(134,51),(110,50),(86,43)]

def pod(s):
    out = smooth([(s*x, z) for x, z in POD], 5)
    root = smooth([(s*x, z) for x, z in [(44,26),(46,2),(58,-14),(84,-25),(120,-26),(150,-20),(168,0),(170,26),(158,50),(134,58),(104,57),(70,46),(52,40)]], 5)
    slab('Yoke | spar', root, [(-3,-26),(-.4,-24),(0,-21),(0,2),(-.6,5),(-2.6,7.4)], 'potting')
    # a dark reveal, then the face: one moulding, its edge as round as a pebble's
    slab('Thumb | reveal', out, [(1.5,4),(1.5,10.4),(.9,11),(-1.5,11)], 'seal')
    slab('Thumb | pod', out, [(-.2,6),(0,9),(0,15.4),(-.35,17.6),(-1.3,19.2),(-2.9,20.2),(-5.4,20.7)], 'case')
    face = 20.7
    # a hat the thumb rocks four ways, with a press in the middle
    with group('Hat', p(s*122, 25, face)):
        badge('Hat | well', 0, 0, -.5, 15.4, 1.3, 'seal', 0, 48)
        turn('Hat | ring', (0,0,0), Y, [(-.0004,.0150),(.0011,.0150),(.0016,.0145),(.0013,.0138),(-.0004,.0136)], 'crown', 56)
        turn('Hat | dish', (0,0,0), Y, [(.0000,.0131),(.0030,.0131),(.0039,.0126),(.0042,.0117),(.0036,.0094),(.0027,.0072),(.0024,.0060),(.0010,.0058)], 'press', 56)
        turn('Hat | press', (0,0,0), Y, [(.0010,.0051),(.0036,.0051),(.0042,.0047),(.0044,.0036),(.0043,0)], 'knob', 40)
        for k in range(4):
            a = k*pi/2
            def at(x, z): return (x*cos(a)-z*sin(a), x*sin(a)+z*cos(a))
            trace([at(-1.7,9.5), at(0,10.8), at(1.7,9.5)], 4.12, 'inked', .22, name='Legend')
    # a roller for the finger that does not have to be looked at
    with group('Roller', p(s*86, 21, face)):
        pane('Roller | well', 0, 0, -.6, 11.6, 25, 4.2, 1.3, 'seal', 0)
        surround('Roller | lip', 0, 0, -.2, 13.2, 26.6, 5, .8, 1.0, 'crown', .22)
        cyl('Roller | barrel', p(-3.9, 0, -3.6), p(3.9, 0, -3.6), .0092, 'knob', .0008, 48)
        for k in range(30):
            a = tau*k/30
            box('Roller | knurl', p(0, 9.2*sin(a), -3.6+9.2*cos(a)), (.0066, .00078, .00074), 'rubber', .0002, (a, 0, 0))
        for t in SIDES:
            ring('Roller | rim', p(t*3.9, 0, -3.6), X, .0091, .00042, 'machined', 48)
    # two keys in one well
    pane('Key | well', s*117, -6, face-.5, 40.5, 12.4, 4, 1.3, 'seal', 0)
    for j in SIDES:
        u = s*(117+j*9.95)
        slab('Key | cap', rounded(18.6, 10.8, 3, u, -6, 5), [(0,face),(0,face+1.5),(-.3,face+2.2),(-1.1,face+2.6)], 'press')
        d = face+2.74
        if s < 0 and j > 0:                         # the hold it is driving in
            arc(2.5, -100, 100, d, 'inked', .2, u, -6.8); trace([(u, -6.8), (u+1.3, -4.9)], d, 'inked', .2, name='Legend')
        elif s < 0:
            letter('SET', u, -6, d, 2.9, 'inked', 600, 1.10)
        elif j > 0:                                 # back
            trace([(u-2.4,-4.6),(u+1.3,-4.6),(u+2.3,-5.6),(u+2.3,-6.8),(u+1.3,-7.8),(u-1,-7.8)], d, 'inked', .2, name='Legend')
            trace([(u-1.2,-3.3),(u-2.5,-4.6),(u-1.2,-5.9)], d, 'inked', .2, name='Legend')
        else:
            letter('OK', u, -6, d, 2.9, 'inked', 600, 1.10)
    letter('PACE' if s < 0 else 'VIEW', s*122, 43.2, face+.06, 2.5, 'inked', 500, 1.2)
    badge('Lamp | pip', s*86, 4.4, face-.1, .8, .4, 'aqua' if s < 0 else 'plate', 0, 14)

def paddle(s):
    # brake and regeneration, for the fingers behind the grip
    q = smooth([(s*x, z) for x, z in [(112,-14),(117,-4),(121,14),(124,44),(134,62),(146,56),(149,24),(145,-6),(134,-18),(120,-20)]], 4)
    slab('Paddle | blade', q, [(-1.2,-49),(0,-47.6),(0,-44.4),(-1.2,-43)], 'case')
    q = smooth([(s*x, z) for x, z in [(129,8),(130,40),(137,60),(146,54),(147,22),(143,4)]], 4)
    slab('Paddle | pad', q, [(-1.6,-52),(0,-50.6),(0,-48)], 'rubber')
    cyl('Paddle | pivot', p(s*122, 6, -47), p(s*122, 6, -20), .0085, 'case', .001)

def hub():
    slab('Centre | housing', HUB, [(-16,-62),(-9,-58),(-3,-44),(0,-22),(0,19),(-.8,21)], 'potting')
    # a hair of satin metal round the cap, and the cap itself: skin over foam, higher in the middle
    slab('Centre | trim', HUB, [(-2.4,20),(-.1,20),(.25,21),(.25,23.6),(-.2,24.6),(-.9,24.8),(-1.3,24)], 'plate')
    slab('Centre | shut line', HUB, [(-2.6,23),(-1.3,23)], 'seal')
    rows = [[p(u, v, d) for u, v in swell(HUB, by)] for by, d in ((-2.3,20),(-2.2,29),(-2.5,31.6),(-3.4,33.6),(-5.0,34.9))]
    for f in (.90, .80, .66, .50, .34, .18, .06):
        rows.append([p(u*f, v*f, 43.2-8.4*f**2.6) for u, v in HUB])
    shade(loft('Centre | cap', rows, 'wheel'), 1.2)
    # the seam across it, where the lower part is pressed for the horn
    def on(u, v, up=0): return p(u, v, crown(u, v)+up)
    dip = lambda x: -17-9*(1-(x/47)**2)
    wire('Centre | seam', [on(x, dip(x), -.12) for x in [-47+94*i/30 for i in range(31)]], .00046, 'seal', res=1)
    # the maker's mark is small, and let in
    for i in (-1, 0, 1):
        q = [(i*5.2+x, v) for x, v in [(-3.0,12.4),(.3,12.4),(3.1,5),(-.2,5)]]
        plaque('Mark | inlay', q, crown(i*5.2, 9)-.30, .5, 'enamel' if i == 1 else 'machined', .1)
    letter('ARGALI', 0, -2.6, crown(0, -3)+.05, 3.1, 'plate', 600, 1.5)
    # what the machine does by itself: five pips behind one dark window along the top edge
    d = crown(0, 31)
    slab('Assist | window', rounded(34, 3.6, 1.7, 0, 31, 5), [(0,d-1.6),(0,d+.1),(-.3,d+.35)], 'filter')
    for i in range(-2, 3):
        pane('Assist | pip', 5.6*i, 31, d+.36, 3.6, 1.0, .45, .1, 'aqua' if abs(i) < 2 else 'crown', 0)

def assembly():
    for s in SIDES:
        grip(s)
        spoke(s)
        pod(s)
        paddle(s)
    hub()
