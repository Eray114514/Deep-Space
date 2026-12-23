"""The two gates. Berth metres, +Z outbound, +Y up.

A01 is a canyon: two thick shells with a lit city between them. The seam opens like a jaw
from the bows of both wings toward the lock, so every deck line and every
shell edge leads the eye to the gate. Port is tall (control, passengers),
starboard is broad (freight). The top stays open and the wall over the lock
leans back, so the sun reaches the bottom of the canyon.

Clear of every part: the capture cone, r < .58 z, and everything past
z = 310 within 880 m of the axis.

B01 receives hulls longer than its own terminal is wide. It is a mouth:
one visor, one jaw and a colonnade of blades on either side of the lock.
"""
from math import cos, hypot, radians, sin
import random
from mathutils import Vector
from armour import ASH, DEEP, FLOOR, HULL, MID, PALE, SHELL, Block, Sheet, Shop, area, bright, prism, rect
from dressing import WALL, line as lay
from kit import family


def skin(size, coat, fine=5.6, **kw):
    if coat is HULL: coat, size = SHELL, size*.74
    style = dict(size=size, coat=coat, fine=fine, gap=.3+size*.006, depth=1.4+size*.018,
                 lip=.12+size*.004, rise=.25+size*.007, course=round(size*.66, 1), accent=MID if coat is SHELL else None)
    # Strakes no lower than a channel needs for its plant.
    if size >= 35 and fine and coat not in (DEEP, FLOOR): style.update(works=1.15, depth=7, gap=.24+size*.003, course=max(34, style['course']))
    style.update(kw)
    style.setdefault('lapped', coat is SHELL and bool(style.get('works')))
    return style


def clear(p):
    """Outside the capture cone of A01, its holding box and the lock."""
    if p.z > 308: return max(abs(p.x), abs(p.y)) > 900
    return hypot(p.x, p.y) > max(112, .58*max(0, p.z)+16) and not (abs(p.x) < 140 and -60 < p.y < 60)


def capital(p):
    """The same for B01, whose traffic is ten times the size."""
    return p.z < -12 and abs(p.x) > 250 or abs(p.x) > 236+max(0, p.z)*.3 or p.y > 214 or p.y < -230


def between(a, b, t):
    return tuple(p+(q-p)*t for p, q in zip(a, b))


def offset(a, b, d):
    """Plan line moved sideways; positive d is to the right of a -> b."""
    n = Vector((b[1]-a[1], a[0]-b[0])).normalized()*d
    return (a[0]+n.x, a[1]+n.y), (b[0]+n.x, b[1]+n.y)


def band(shop, p, q, low, high, recess, style, bays, pylon=(5, HULL), trim=(0, 0)):
    """Occupied decks between two plan points, left to right from outside.
    `low` and `high` are heights at each end, `trim` shortens the run."""
    p, q = Vector((p[0], 0, p[1])), Vector((q[0], 0, q[1]))
    x = (q-p).normalized()
    p, q = p+x*trim[0], q-x*trim[1]
    f = Sheet(x.cross(Vector((0, 1, 0))), p, x)
    length = (q-p).length
    lo = lambda t: low[0]+(low[1]-low[0])*t
    hi = lambda t: high[0]+(high[1]-high[0])*t
    for i in range(bays):
        a, b = i/bays, (i+1)/bays
        getattr(shop, style.get('kind', 'city'))(f, rect(a*length, b*length, min(lo(a), lo(b)), max(hi(a), hi(b))+3), dict(style, recess=recess))
    if not pylon: return
    w, coat = pylon
    for i in range(1, bays):
        t = i/bays
        x0, y0, y1 = t*length, lo(t), hi(t)+5
        shop.block(f, x0-w/2, x0+w/2, y0, y1, -recess-2, -recess*.18, coat, 'steel', .7)
        shop.block(f, x0-w*.36, x0+w*.36, y0+4, y1-6, -recess*.3, -recess*.18+.5, MID, 'steel', .3)
        for s in (-1, 1):
            shop.block(f, x0+s*w*.5-.25, x0+s*w*.5+.25, y0+6, y1-9, -recess*.6, -recess*.5, 'gold' if style.get('warm', .5) > .5 else 'white', 'steel')
            shop.lamp(f.at(x0+s*(w*.5+2), (y0+y1)/2, -recess*.55), f.x*s, .6, 44, -.6)


def post(shop, corner, a, b, y0, y1, inset=4, width=13):
    """Corner column between two runs of decks."""
    c = Vector(corner)
    u, v = ((Vector(p)-c).normalized() for p in (a, b))
    o = c+(u+v)*inset
    plan = [tuple(q) for q in (o, o+u*width, o+(u+v)*width, o+v*width)]
    prism(shop, plan, 0, y1, y0, 0, {'*': skin(26, HULL, 0), 'top': None, 'bottom': None}, chamfer=2).build()


class Wing:
    """One side of the canyon. s is +1 to starboard."""
    def __init__(self, s, near, far, bow, heel, front, rear, jaw, warm, channels):
        self.s, self.front, self.rear, self.jaw, self.warm, self.channels = s, front, rear, jaw, warm, channels
        self.near, self.far, self.bow, self.heel = near, far, bow, heel

    def plan(self, points):
        return [(self.s*x, z) for x, z in points]


def raked(y0, z0, y1, z1, sign):
    """Plane through two heights along z, facing up (+1) or down (-1)."""
    return (0, sign, -sign*(y1-y0)/(z1-z0)), (0, y0, z0)


# Channels around the lower shell.
BOW = (-160, -141), (-98, -75)


def wing(shop, w):
    s, blocks = w.s, []
    out = lambda a, b, d: offset(a, b, -d)
    near, far, bow, heel = w.near, w.far, w.bow, w.heel
    back, jaw = -478, w.jaw
    # Channels carry on around the corners of both blades.
    run = dict(channels=w.channels)
    # Front blade.
    a, d = between(near, far, .36), between(bow, heel, .44)
    blocks.append(prism(shop, w.plan([a, far, bow, d]), 0, raked(w.front[0], far[1], w.front[1], a[1], 1), raked(w.jaw[0], far[1], w.jaw[1], near[1], -1), (7, 17, 9, -17),
                        {'*': skin(74, HULL, **run), 'top': skin(74, HULL), 'bottom': skin(60, DEEP, 9), 0: skin(66, HULL, open=.1, **run), 1: skin(58, HULL, open=.1, **run), 3: skin(60, DEEP, 9)}, chamfer=5.5))
    # Rear mass, proud of the blade on both faces.
    e, _ = out(between(near, far, .315), far, -7)
    g, _ = out(between(bow, heel, .475), heel, 9)
    i = (heel[0]+9, heel[1])
    blocks.append(prism(shop, w.plan([(near[0]-6, near[1]), e, g, i, (i[0], back), (near[0]-6, back)]), 0,
                        raked(w.rear[0], e[1], w.rear[1], back, 1), raked(w.jaw[0]+(w.jaw[1]-w.jaw[0])*.685+3, e[1], w.jaw[1]+3, near[1], -1), (7, 17, 9, 9, 0, 0),
                        {'*': skin(86, HULL, open=.16, **run), 'top': skin(86, HULL), 'bottom': skin(60, DEEP, 9), 0: skin(60, HULL, open=.12, **run), 1: skin(60, HULL, open=.12, **run), 4: None, 5: None}, chamfer=6.5))
    # Core seen through the slot between them.
    c0, c1 = out(near, far, -15), out(bow, heel, -15)
    blocks.append(prism(shop, w.plan([(c0[0][0], near[1]), (c0[1][0], far[1]-24), (c1[0][0]-4, bow[1]-24), (c1[1][0], heel[1]), (heel[0]-15, back), (near[0]+15, back)]), 0,
                        w.front[0]-16, w.jaw[1]-30, (7, 17, 9, 9, 0, 0), {'*': skin(24, DEEP, 0), 'bottom': None, 4: None, 5: None}, chamfer=0))
    # Lower shell: apron falling to the forecourt, quay in front of the city.
    r0, _ = out(bow, heel, 4)
    blocks.append(Block(shop, {
        'apron': ((-.599*s, .705, .381), (84*s, -57, 22), skin(60, MID, depth=9, channels=((-76, -57), (-128, -98), (-168, -150)))),
        'top': ((0, 1, .012), (0, -44, 22), skin(52, FLOOR, works=1.4, depth=6, course=46)),
        'cheek': ((0, .03, 1), (0, -190, 300), skin(64, HULL, depth=9, channels=BOW)),
        'nose': ((s*.216, .03, .97), (s*far[0], -190, 299), skin(64, HULL, depth=9, channels=BOW)),
        'flank': ((s*.8562, .09, .5166), (s*r0[0], -190, r0[1]), skin(80, HULL, channels=BOW)),
        'stern': ((s, .09, 0), (s*(heel[0]+4), -190, heel[1]), skin(80, HULL, channels=BOW)),
        'bottom': ((0, -1, 0), (0, -204, 0), None),
        'back': ((0, 0, -1), (0, 0, back), None),
        'in': ((-s, 0, 0), (s*60, 0, 0), None)}, chamfer=lambda k: 0 if {'bottom', 'back', 'in'} & set(k) else 5))
    blocks[-1].open('top', (s*40, -44, -30), (s*700, -44, -500), None)
    # Floodlights on the quay's edge rake the machinery down the apron.
    n = Vector((-.599*s, .705, .381)).normalized()
    edge = n.cross(Vector((0, 1, .012))).normalized()*s
    fall = edge.cross(n)*(1 if edge.cross(n).y < 0 else -1)
    for z in range(58, 290, 38):
        g = Sheet(n, (s*(99.3+.636*(z-22)), -44, z), edge)
        for x in (-7, 7): shop.block(g, x-.45, x+.45, -.45, .45, -7, 10.5, 'steel', 'steel')
        shop.box(g.at(0, 0, 11.5), fall, n, edge, (2.8, 2.4, 18), 'slate', .5)
        face = Sheet(fall, g.at(0, 0, 11.5)+fall*1.4, edge)
        for x in (-6, 0, 6): shop.block(face, x-2.5, x+2.5, -.8, .8, 0, .2, 'white', 'steel')
        shop.lamp(g.at(0, 0, 9.4), fall*.86-n*.5, 1.15, 250, .1)
    # Flank shield: a second skin over the seam, folded at the waist.
    j, _ = out(between(bow, heel, .2), heel, 15)
    k = (heel[0]+15, heel[1]-4)
    shield = {'top': ((0, 1, 0), (0, jaw[1]+52, 0), skin(60, HULL)), 'bottom': ((0, -1, 0), (0, -128, 0), skin(60, DEEP, 9)),
              'rake': ((-s*.5166*.86, .5, .8562*.86), (s*j[0], -20, j[1]), skin(50, HULL)),
              'back': ((0, 0, -1), (0, 0, back), None), 'in': ((-s, 0, 0), (s*(j[0]-60), 0, 0), None)}
    for name, n, at in (('flank', (s*.8562, .5166), j), ('stern', (s, 0), k)):
        for fold, lift in (('up', .16), ('low', -.2)):
            shield[name+fold] = ((n[0], lift, n[1]), (s*at[0], -30, at[1]), skin(88, HULL, open=.2))
    blocks.append(Block(shop, shield, chamfer=lambda k: 0 if {'back', 'in'} & set(k) else 5))
    # City along the seam: channel side, bow, then the open part of the flank.
    warm = dict(warm=w.warm, bay=(22, 52), decks=3)
    tail = between(bow, heel, .34)
    side = (jaw[0], jaw[0]+(jaw[1]-jaw[0])*.4)
    low, high = -50, jaw[0]+2
    if s > 0: runs = (near, far, jaw[::-1], (0, 15)), (far, bow, (high, high), (19, 14)), (bow, tail, side, (15, 0))
    else: runs = (far, near, jaw, (15, 0)), (bow, far, (high, high), (14, 19)), (tail, bow, side[::-1], (0, 15))
    for (p, q, top, trim), depth, n, look in zip(runs, (19, 15, 14), (5, 2, 3), (warm, dict(warm, bay=(16, 26)), warm)):
        band(shop, *w.plan([p, q]), (low, low), top, depth, look, n, (5, HULL) if n > 2 else (3, HULL), trim)
    for c, p, q in ((far, near, bow), (bow, far, heel)): post(shop, *w.plan([c, p, q]), low, high+9)
    return blocks


def forecourt(shop):
    lane = dict(grid=5.5, rise=0)
    # Both ramps end where they meet the aprons of the wings, under a kerb
    # that closes the ends of the service channels.
    for n, at, z0, z1, size, floor, riser in (((0, .9135, .4067), (0, -57, 22), 12, 118, 44, -170, skin(40, DEEP, 0)), ((0, .9432, .332), (0, -186, 303), 104, 303, 58, -200, None)):
        def seam(s, z):
            y = at[1]-(z-at[2])*n[2]/n[1]
            return Vector((s*(84+(.705*(y+57)+.381*(z-22))/.599), y, z))
        ends = {}
        for s in (-1, 1):
            a, b = seam(s, z0), seam(s, z1)
            ends['l' if s < 0 else 'r'] = ((s*(b.z-a.z), 0, -s*(b.x-a.x)), tuple(a+Vector((s*2, 0, 0))), None)
        Block(shop, {'top': (n, at, skin(size, FLOOR, 5.6, **lane)), 'riser': ((0, 0, 1), (0, 0, z1), riser), **ends,
                     'bottom': ((0, -1, 0), (0, floor, 0), None), 'back': ((0, 0, -1), (0, 0, z0), None)}, chamfer=lambda k: 2.4 if riser and set(k) == {'top', 'riser'} else 0).build()
        for s in (-1, 1):
            a, b = seam(s, max(z0+3, 24)), seam(s, z1-2)
            g = Sheet(n, a, b-a)
            if g.y.x*s < 0: g = Sheet(n, b, a-b)
            length, r = (b-a).length, random.Random('kerb/%d/%d' % (z0, s))
            count = round(length/23)
            for k in range(count):
                x0, x1 = length*k/count+.2, length*(k+1)/count-.2
                shop.block(g, x0, x1, -4, 5.4, -13, 5.6+r.choice((0, 0, .5)), HULL, MID, .6)
                shop.block(g, x0+.5, x1-.5, -6.6, -3.8, -2, 1.1, MID, 'steel', .25)
                if k % 2: shop.block(g, x0+6, x1-6, -2.4, 3.4, 5, 7.6, MID, 'steel', .4)
    # Cargo lifts down the middle of the lower ramp.
    f = Sheet((0, .9432, .332), (0, -186, 303), (0, -.332, .9432))
    lay(shop, f, rect(-196, 0, -26, 26), bright(FLOOR), 'A01/ramp', (0, 48, family('hatch')+family('patch'), 1))
    f = Sheet((0, 0, 1), (0, 0, 119))
    shop.city(f, rect(-92, 92, -119, -104), dict(kind='city', recess=6, warm=.2, decks=9, bay=(24, 50), rails=False))
    # Approach lights: two converging rows, and a centre line near the sill.
    for y0, z0, y1, z1 in ((-186, 302, -121, 122), (-98, 114, -68, 47)):
        run = Vector((0, y1-y0, z1-z0))
        n, length = round((z0-z1)/17), run.length
        g = Sheet(Vector((1, 0, 0)).cross(run), (0, y0, z0), (1, 0, 0))
        for k in range(n):
            y = length*(k+.5)/n
            z = z0+(z1-z0)*(k+.5)/n
            for s in (-1, 1):
                x = s*(48+z*.09)
                shop.block(g, x-1.5, x+1.5, y-5, y+5, -.6, .55, 'slate', 'steel', .3)
                shop.block(g, x-.5, x+.5, y-4, y+4, .5, .8, 'white', 'steel')
                shop.lamp(g.at(x, y, 4.4), (0, -1, 0), .62, 17, -1.1)
            if z < 150: shop.block(g, -.35, .35, y-1.4, y+1.4, -.6, .4, 'gold', 'steel')


def belt(shop):
    """One unbroken fender line around both wings and the forecourt."""
    prism(shop, [(-186, 306), (186, 306), (366, 287), (654, -190), (654, -478), (-654, -478), (-654, -172), (-356, 289)], -198, -187, -212, 0,
          {'*': skin(70, ASH, 0, lip=1.1), 'top': skin(60, MID), 4: None}, chamfer=3.4).build()


def keel(shop):
    """Prow and belly."""
    sides = {}
    for s in (-1, 1):
        sides['flank%d' % s] = ((s*.675, -.616, .407), (s*636, -222, -190), skin(88, MID, 9))
        sides['stern%d' % s] = ((s*.788, -.616, 0), (s*636, -222, -190), skin(88, MID, 9))
    hull = Block(shop, {
        'bow': ((0, -.74, .67), (0, -214, 300), skin(74, HULL, 9, open=.16)), 'belly': ((0, -1, .085), (0, -404, 85), skin(104, HULL, 9)),
        'top': ((0, 1, 0), (0, -206, 0), None), 'back': ((0, 0, -1), (0, 0, -478), None), **sides}, chamfer=lambda k: 0 if {'top', 'back'} & set(k) else 9)
    # Observation galleries look straight down on the world.
    glazed = dict(kind='city', recess=9, warm=.85, bay=(24, 40), decks=3, rails=False, trim='pearl', glow=1.3)
    hull.open('belly', (-13, -404, 40), (13, -404, -440), dict(kind='trench', recess=13), 5)
    for x, z in ((-128, -20), (112, 30)): hull.open('belly', (x-13, -404, z), (x+13, -404, -430), glazed, 5)
    hull.open('bow', hull.at('bow', .2, -330), hull.at('bow', .8, -306), dict(glazed, bay=(26, 60), decks=9), 5)
    hull.build()


def around(right):
    """Outline from its right half, given from the bottom up."""
    return right+[(-x, y) for x, y in right[::-1]]


def portal(shop, outer, mouth, flange, z0, z1, back, size=40):
    """Deep frame around a lock. The reveal runs from the mouth at z1 in to
    the flange at z0."""
    axis = Vector((0, 0, 1))
    for i in range(8):
        j = (i+1) % 8
        a, b = Vector((*outer[i], z1)), Vector((*outer[j], z1))
        c, d = Vector((*mouth[i], z1)), Vector((*mouth[j], z1))
        e = Vector((*flange[i], z0))
        lead = (d-c).cross(e-c).normalized()
        if lead.z < 0: lead = -lead
        m0, m1 = axis.cross(a-c).normalized(), axis.cross(b-d).normalized()
        if m0.dot(b-a) > 0: m0 = -m0
        if m1.dot(a-b) > 0: m1 = -m1
        Block(shop, {'front': (axis, a, skin(size, ASH, 3.2, grid=6)), 'out': ((b-a).cross(axis), a, skin(size, MID, 5.6)),
                     'reveal': (lead, c, None), 'throat': (axis.cross(b-a), e, None), 'back': (-axis, (0, 0, back), None), 'm0': (m0, a, None), 'm1': (m1, b, None)},
              chamfer=lambda k: 0 if {'back', 'throat', 'm0', 'm1'} & set(k) else 2.6 if 'out' in k else 1.5, edge=skin(20, DEEP, 0)).build()
        # Light line in the mouth of the reveal.
        run = (d-c).normalized()
        h = Sheet(axis, (c+d)/2-axis.cross(run)*4.2, run)
        length = (d-c).length+3
        shop.block(h, -length/2, length/2, -1.6, 1.6, -.4, .6, DEEP, 'steel', .3)
        line(shop, h, (-length/2, 0), (length/2, 0), .6, .45, .8, 40, (0, 0, -1))
        # The reveal is laid in rings around the lock. Two more light
        # channels sit between them, so the depth reads from far out.
        g = Sheet(lead, c, run)
        e1 = Vector((*flange[j], z0))
        at = lambda u, t: g.local(c.lerp(d, u).lerp(e.lerp(e1, u), t))
        n = max(1, round((d-c).length/44))
        for t0, t1 in ((.02, .3), (.38, .66), (.74, 1)):
            for m in range(n):
                q = [(*at(u, t), .22) for u, t in ((m/n, t1), ((m+1)/n, t1), ((m+1)/n, t0), (m/n, t0))]
                if area(q) < 0: q = q[::-1]
                shop.plate(g, q, 0, 4, .4, MID, 'basalt', 5)
        for t in (.34, .70):
            p, q = at(0, t), at(1, t)
            shop.face('seam', [g.at(*at(u, v), -2.6) for u, v in ((0, t+.05), (1, t+.05), (1, t-.05), (0, t-.05))][::1 if lead.dot(axis) > 0 else -1])
            line(shop, g, p, q, -2.6, .5, .42, 20, (0, 0, 1))


def line(shop, f, a, b, z, w, power, reach, aim):
    """Segmented light strip between two local points, with its baked wash."""
    length = hypot(b[0]-a[0], b[1]-a[1])
    x, y = (b[0]-a[0])/length, (b[1]-a[1])/length
    n = max(1, round(length/9))
    for k in range(n):
        lo, hi = length*(k+.06)/n, length*(k+.94)/n
        p = [(a[0]+x*t-y*s*w, a[1]+y*t+x*s*w) for t, s in ((lo, -1), (hi, -1), (hi, 1), (lo, 1))]
        shop.face('white', [f.at(*q, z+.4) for q in p])
        t = (lo+hi)/2
        shop.lamp(f.at(a[0]+x*t, a[1]+y*t, max(z, 0)+2.6), f.x*aim[0]+f.y*aim[1]+f.n*aim[2], power, reach, -1.1)


def wall(shop, port, starboard):
    """Decks behind the gate frame, then two tiers leaning back over it."""
    top = max(port.jaw[1], starboard.jaw[1])
    for s, w in ((-1, port), (1, starboard)):
        a, b = sorted((126*s, (w.near[0]+10)*s))
        band(shop, (a, 10), (b, 10), (-46, -46), (top+16, top+16), 17, dict(warm=w.warm, bay=(18, 34), decks=3), 1, None)
    band(shop, (-128, 14), (128, 14), (74, 74), (top+16, top+16), 13, dict(warm=.85, bay=(24, 40), decks=9), 2, (4, HULL))
    lean = lambda y, z, deg: ((0, sin(radians(deg)), cos(radians(deg))), (0, y, z))
    lo, hi = top+10, 196
    ends = {'l': ((-1, 0, 0), (-262, 0, 0), None), 'r': ((1, 0, 0), (262, 0, 0), None)}
    tier = Block(shop, {'face': (*lean(lo, 20, 21), skin(64, HULL, works=0)), 'bottom': ((0, -1, .42), (0, lo, 20), skin(50, DEEP, 9)),
                        'top': ((0, 1, 0), (0, hi, 0), skin(60, MID)), 'back': ((0, 0, -1), (0, 0, -88), None), **ends},
                 chamfer=lambda k: 0 if {'l', 'r', 'back'} & set(k) else 5)
    for x, w in ((-122, 15), (112, 22)):
        a, b = tier.at('face', .5, lo+16), tier.at('face', .5, hi-9)
        tier.open('face', a+Vector((x-w/2, 0, 0)), b+Vector((x+w/2, 0, 0)), dict(kind='trench', recess=12, glow=1.2), 3.4)
    tier.build()
    # The name of the port over its gate, washed from the ledge below.
    f = Sheet(tier.planes[tier.sides['face']][1], tier.at('face', .5, (lo+hi)/2))
    shop.inscription(f, '\u5929\u9619', 1, 60, DEEP)
    for x in (-62, -36, -12, 12, 36, 62): shop.lamp(f.at(x, -39, 11), (0, .93, -.36), .42, 88, -.1)
    # Galleries either side of it, a main under the eave from end to end.
    tone = .55
    for x0, x1 in ((-258, -136), (130, 258)):
        lay(shop, f, rect(x0, x1, -48, 48), tone, 'A01/name/%d' % x0, (36, 23, WALL, 1), (12, 23, family('ribbon'), 1), (-13, 23, WALL, 1), (-38, 14, 'conduit0', 1))
    lay(shop, f, rect(-104, 92, -49, 49), tone, 'A01/name', (37, 23, family('strip')+family('shelf'), 1), (-41, 14, family('conduit'), 1))
    z = 20-(hi-lo)*.384-13
    band(shop, (-256, z), (256, z), (hi, hi), (hi+17, hi+17), 11, dict(warm=.6, bay=(34, 70), decks=9), 4, (6, HULL))
    Block(shop, {'face': (*lean(hi+15, z+2, 27), skin(76, HULL, channels=((230, 250),))), 'bottom': ((0, -1, .3), (0, hi+15, z+2), skin(50, DEEP, 9)),
                 'top': ((0, 1, .05), (0, 268, -150), skin(70, HULL)), 'back': ((0, 0, -1), (0, 0, -478), None),
                 'l': ((-1, 0, 0), (-300, 0, 0), None), 'r': ((1, .1, 0), (286, 200, 0), skin(60, HULL))},
          chamfer=lambda k: 0 if {'l', 'back'} & set(k) else 6).build()


def spire(shop, x, z0, z1, half, y0, y1, rake=11, taper=2.2, cut=.55, style=None):
    """Blade tower: raked leading edge, vertical trailing edge, sloped crown."""
    m = (z0-z1)*.2
    plan = [(x-half*.3, z0), (x+half*.3, z0), (x+half, z0-m), (x+half, z1+m*.6), (x+half*.4, z1), (x-half*.4, z1), (x-half, z1+m*.6), (x-half, z0-m)]
    look = {'*': skin(52, HULL), 'bottom': None, 0: skin(40, HULL), 'top': skin(30, PALE, 0)}
    look.update(style or {})
    return prism(shop, plan, y0, ((0, 1, cut), (0, y1, z1)), y0-12, (rake, rake*.9, taper, 2, 1, 2, taper, rake*.9), look, chamfer=2.6)


def control(shop):
    """Harbour control: two blades with a lit lift core, and one bridge."""
    a = spire(shop, -318, -14, -236, 21, 300, 690)
    b = spire(shop, -392, -76, -300, 17, 300, 596)
    for t in (a, b): t.build()
    # Lift core between the blades.
    for p, q in (((-376, -96), (-338, -96)), ((-338, -226), (-376, -226))):
        band(shop, p, q, (300, 300), (548, 548), 3, dict(warm=.7, bay=(40, 50), decks=6, rails=False), 1, None)
    # The bridge reaches out over the channel.
    plan = [(-410, -214), (-262, -214), (-250, -60), (-272, 28), (-306, 52), (-352, 52), (-386, 24), (-410, -60)]
    under = prism(shop, plan, 566, 566, 540, -38, {'*': skin(30, HULL, 0), 'top': None, 'bottom': skin(30, DEEP, 0)}, chamfer=0)
    lid = prism(shop, plan, 583, 598, 583, (30, 30, 30, 38, 38, 38, 30, 30), {'*': skin(30, HULL, 0), 'top': skin(34, HULL), 'bottom': skin(30, DEEP, 0)}, chamfer=1.6)
    for t in (under, lid): t.build()
    n = len(plan)
    for i in range(n):
        band(shop, plan[(i+1) % n], plan[i], (566, 566), (580, 580), 2.6, dict(warm=.85, bay=(12, 20), decks=9, rails=False, walk=1), 1, None)
    for x, z, h in ((-318, -200, 812), (-330, -214, 770), (-392, -262, 706)):
        shop.tube([(x, 600, z), (x, h-44, z)], 3, 'alloy', 8)
        shop.tube([(x, h-46, z), (x, h, z)], 1.3, 'alloy', 6)
        shop.tube([(x, h, z), (x, h+2, z)], 2, 'strobe', 8)


def lifts(shop):
    """Freight control on the starboard roof: one low, broad deckhouse."""
    base = prism(shop, [(330, -24), (470, -52), (500, -150), (500, -330), (330, -330)], 210, 262, 196, (24, 9, 6, 4, 6), {'*': skin(48, HULL)}, chamfer=4)
    base.build()
    plan = [(500, -300), (352, -300), (352, -58), (462, -78), (492, -160)]
    n = len(plan)
    for i in range(n): band(shop, plan[i], plan[(i+1) % n], (258, 258), (276, 276), 7, dict(warm=.5, bay=(18, 34), decks=9, rails=False), 1, None)
    prism(shop, plan, 278, ((0, 1, .07), (0, 304, -300)), 276, (9, 9, 9, 24, 12), {'*': skin(44, HULL), 'bottom': skin(40, DEEP, 0)}, chamfer=4).build()
    for x, z, h in ((470, -262, 92), (452, -276, 58)): shop.tube([(x, 296, z), (x, 304+h, z)], 1.6, 'alloy', 6)


def head(shop):
    """Mass behind the canyon that carries both wings into the terminal."""
    prism(shop, [(-606, -300), (-560, -206), (-280, -120), (300, -120), (500, -190), (606, -330), (606, -478), (-606, -478)], 100, 262, 64, (8, 8, 8, 8, 8, 0, 0, 0),
          {'*': skin(96, HULL, open=.2), 6: None, 'bottom': None}, chamfer=8).build()
    neck(shop, -52, -468)


def neck(shop, y, z):
    """Ring over the joint with the terminal hull."""
    w, h, c = 1330, 846, 160
    pts = [(w/2, y+h/2-c), (w/2-c, y+h/2), (-w/2+c, y+h/2), (-w/2, y+h/2-c), (-w/2, y-h/2+c), (-w/2+c, y-h/2), (w/2-c, y-h/2), (w/2, y-h/2+c)]
    planes = {'front': ((0, 0, 1), (0, 0, z), skin(90, MID, 9)), 'back': ((0, 0, -1), (0, 0, z-88), skin(90, MID, 9))}
    for i, (p, q) in enumerate(zip(pts, pts[1:]+pts[:1])):
        n = Vector((q[1]-p[1], p[0]-q[0], 0))
        if n.x*p[0]+n.y*(p[1]-y) < 0: n = -n
        planes['rim%d' % i] = (n, (*p, 0), skin(100, MID, 9))
    Block(shop, planes, chamfer=9).build()


def a01(palette):
    shop = Shop('A01', palette)
    shop.free = clear
    port = Wing(-1, (196, -36), (280, 300), (346, 286), (640, -170), (206, 226), (318, 336), (-6, 92), .8, ((58, 76), (128, 150), (232, 251), (287, 306)))
    starboard = Wing(1, (196, -36), (284, 300), (356, 284), (640, -190), (132, 148), (208, 230), (2, 76), .45, ((52, 70), (98, 118), (174, 193)))
    belt(shop)
    keel(shop)
    parts = wing(shop, port)+wing(shop, starboard)
    forecourt(shop)
    wall(shop, port, starboard)
    head(shop)
    for b in parts: b.build()
    portal(shop, around([(91, -70), (131, -30), (131, 36), (91, 76)]), around([(77, -53), (93, -29), (93, 32.2), (74.8, 59)]),
           around([(60, -39.2), (71.6, -28.5), (71.6, 28.5), (58.5, 39.4)]), 21, 45, -12)
    control(shop)
    lifts(shop)
    return shop


def shutter(shop):
    """Capital lock, sealed. Two leaves meet in a stepped joint and are held
    by bolts the size of a ship."""
    f = Sheet((0, 0, 1), (0, 0, 0), (1, 0, 0))
    shop.mass(DEEP, [f.at(x, y, 4) for x, y in ((-190, -90), (190, -90), (190, 90), (-190, 90))])
    shop.face('seam', [f.at(x, y, 4.2) for x, y in ((-190, -90), (190, -90), (190, 90), (-190, 90))])
    look = skin(46, DEEP, 5.6, depth=5, lip=1.3, accent=MID)
    for y0, y1, step in ((-90, -33, 21), (-27, 27, -21), (33, 90, 21)):
        for s in (-1, 1):
            a, b = (step+3.2, 190) if s > 0 else (-190, step-3.2)
            g = Sheet((0, 0, 1), (0, 0, 13), (1, 0, 0))
            shop.armour(g, rect(a, b, y0, y1, 1.6), look)
    # Bolt channels between the belts, lit from both ends.
    for y in (-30, 30):
        line(shop, f, (-184, y), (184, y), 5.4, .5, .5, 26, (0, 0, 1))
    for y in (-30, 30):
        for x in (-128, -58, 0, 58, 128):
            shop.block(f, x-15, x+15, y-9.5, y+9.5, 5, 15.6, DEEP, 'steel', 1.6)
            shop.block(f, x-10.5, x+10.5, y-2.2, y+2.2, 15.2, 17.4, MID, 'steel', .5)
            for s in (-1, 1): shop.block(f, x+s*12.6-.5, x+s*12.6+.5, y-3.6, y+3.6, 15.4, 16.1, 'amber', 'steel')


def b01(palette):
    shop = Shop('B01', palette)
    shop.free = capital
    parts = []
    # Visor: a flat brow over the lock, its soffit rising outward.
    back = -640
    visor = [(-640, back), (640, back), (640, -170), (540, 140), (310, 236), (-310, 236), (-540, 140), (-640, -170)]
    soffit = raked(128, 34, 214, 236, -1)
    up = prism(shop, visor, 210, raked(392, -470, 300, 236, 1), soffit, (0, 10, 17, 24, 27, 24, 17, 10),
               {'*': skin(104, HULL, 9), 0: None, 4: skin(84, HULL, 9, works=0), 'top': skin(118, HULL, 9, open=.14), 'bottom': skin(84, DEEP, 9)}, chamfer=7)
    up.planes.append(('flat', Vector((0, -1, 0)), -128., None))
    parts.append(up)
    # Second brow, set back on the first.
    crest = prism(shop, [(-430, back), (470, back), (470, -210), (350, -70), (-290, -40), (-430, -190)], 360, raked(470, back, 418, -40, 1), 330, (0, 12, 20, 26, 20, 12),
                  {'*': skin(92, HULL, 9, open=.18), 0: None, 'bottom': None}, chamfer=7)
    parts.append(crest)
    # Jaw: a forecourt that falls away from the sill, over a deep prow.
    jaw = {'court': (*raked(-100, 40, -214, 452, 1), skin(66, FLOOR, 9, grid=9)), 'top': ((0, 1, 0), (0, -100, 0), None),
           'lip': ((0, .12, 1), (0, -214, 452), skin(80, HULL, 9)), 'prow': ((0, -.68, .73), (0, -262, 440), skin(90, HULL, 9, open=.14)),
           'belly': ((0, -1, .12), (0, -448, -60), skin(118, HULL, 9)), 'back': ((0, 0, -1), (0, 0, back), None)}
    for s in (-1, 1):
        jaw['cheek%d' % s] = ((s*.45, .10, .89), (s*262, -214, 452), skin(80, HULL, 9))
        jaw['flank%d' % s] = ((s*.88, .10, .46), (s*470, -214, 330), skin(100, HULL, 9))
        jaw['stern%d' % s] = ((s, .10, 0), (s*646, -214, 0), skin(100, HULL, 9))
        jaw['bilge%d' % s] = ((s*.74, -.66, .12), (s*600, -300, -40), skin(110, MID, 9))
    low = Block(shop, jaw, chamfer=lambda k: 0 if {'back', 'top'} & set(k) else 7)
    low.open('belly', (-40, -448, 40), (40, -448, -420), dict(kind='trench', recess=22), 7)
    parts.append(low)
    # Decks from the lock out to the bow and back along both flanks.
    for s, warm in ((-1, .75), (1, .4)):
        side = lambda pts: [(s*x, z) for x, z in pts]
        near, far, bow, heel, tail = (266, -4), (478, 196), (546, 176), (646, -150), (646, back)
        runs = [(near, far, (136, 206), 5, 26), (far, bow, (206, 206), 1, 14), (bow, heel, (200, 200), 4, 18), (heel, tail, (200, 200), 5, 18)]
        for p, q, top, n, deep in runs:
            if s < 0: p, q, top = q, p, top[::-1]
            band(shop, *side([p, q]), (-150, -150), top, deep, dict(warm=warm, bay=(34, 70), decks=5, rails=False), n, (9, HULL) if n > 1 else None)
        for c, p, q in ((far, near, bow), (bow, far, heel), (heel, bow, tail)): post(shop, *side([c, p, q]), -160, 214, 3, 26)
        # Colonnade.
        a, b = Vector((s*near[0], near[1])), Vector((s*far[0], far[1]))
        d = (b-a).normalized()
        n = Vector((d.y, -d.x))*(1 if s < 0 else -1)
        if n.y < 0: n = -n
        for t, w, reach in ((.13, 15, 34), (.37, 18, 46), (.62, 21, 58), (.88, 24, 70)):
            c = a.lerp(b, t)
            z = c.y
            plan = [tuple(c-d*w-n*10), tuple(c+d*w-n*10), tuple(c+d*w*.52+n*reach), tuple(c-d*w*.52+n*reach)]
            parts.append(prism(shop, plan, -110, 128+max(0, z-34)*.42, -170, (0, 2, 9, 2), {'*': skin(62, HULL, 9), 2: skin(50, HULL, 9), 0: None, 'top': None, 'bottom': None}, chamfer=4))
    # The bridge looks out through the brow, under the number of the berth.
    front = up.sides[4]
    f = Sheet(up.planes[front][1], up.at(4, .5, 262))
    up.open(4, up.at(4, .22, 226), up.at(4, .78, 244), dict(kind='city', recess=12, warm=.8, bay=(26, 50), decks=9, rails=False, trim='pearl', glow=1.2), 5)
    for b in parts: b.build()
    shop.inscription(f, 'B01', 6, 62, DEEP, 3, .2)
    for x in (-88, -44, 0, 44, 88): shop.lamp(f.at(x, -34, 12), (0, .92, -.39), .42, 96, -.1)
    for x0, x1 in ((-306, -112), (112, 306)):
        lay(shop, f, rect(x0, x1, -8, 46), .55, 'B01/name/%d' % x0, (30, 23, WALL, .9), (5, 23, family('ribbon')+WALL, .9))
    # A stand on either bow, clear of the lane.
    n = low.planes[low.sides['court']][1]
    for s in (-1, 1):
        p, q = (Vector((s*x, -100-(z-40)*114/412, z)) for x, z in ((402, 232), (394, 362)))
        lay(shop, Sheet(n, (p+q)/2, q-p), rect(-68, 68, -37, 37), bright(FLOOR), 'B01/court/%d' % s, (0, 72, family('pad'), 1))
    # The whole forecourt is lit from the underside of the brow.
    under = up.planes[up.sides['bottom']][1]
    g = Sheet(under, up.at('bottom', .5, 170), (1, 0, 0))
    for y in (-62, 0, 62):
        for x in (-352, -176, 0, 176, 352):
            shop.block(g, x-26, x+26, y-4.6, y+4.6, -.5, 2.4, 'slate', 'steel', .6)
            for u in (-17, 0, 17): shop.block(g, x+u-7, x+u+7, y-2.6, y+2.6, 2.2, 2.7, 'white', 'steel')
            shop.lamp(g.at(x, y, 30), (0, -1, -.35), 1.7 if x else 2.2, 460, .1)
    portal(shop, around([(214, -122), (268, -68), (268, 78), (214, 132)]), around([(192, -104), (222, -62), (222, 68), (190, 112)]),
           around([(172, -88), (188, -64), (188, 66), (170, 90)]), 24, 72, 0, 60)
    shutter(shop)
    # Approach lights down the forecourt.
    run = Vector((0, -114, 412))
    g = Sheet(Vector((1, 0, 0)).cross(-run), (0, -100, 40), (1, 0, 0))
    for k in range(18):
        t = (k+.5)/18
        y, z = -run.length*t, 40+412*t
        for s in (-1, 1):
            x = s*(118+z*.13)
            shop.block(g, x-2.4, x+2.4, y-8, y+8, -.6, .7, 'slate', 'steel', .4)
            shop.block(g, x-.9, x+.9, y-6.6, y+6.6, .6, 1, 'white', 'steel')
            shop.lamp(g.at(x, y, 6), (0, -1, 0), .62, 24, -1.1)
    neck(shop, -37, -628)
    # Pilotage: a pair of blades on the crest, off the axis.
    for t in (spire(shop, 300, -250, -520, 26, 420, 800), spire(shop, 214, -330, -560, 20, 420, 680)): t.build()
    for x, z, h in ((300, -470, 900), (318, -486, 860)): shop.tube([(x, 700, z), (x, h, z)], 3, 'alloy', 8)
    return shop
