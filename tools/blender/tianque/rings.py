"""The four orbital rings. Station metres, +Y up.

A ring is a run of straight lengths about two kilometres long, joined at
open expansion gaps. A handful of patterns covers every ring: each is drawn
once, in its own frame with +X along the ring, +Y up and +Z outward from the
reference radius, and placed many times by `mounts`. Only the outline and
the lit windows are repeated in the permanent shell.
"""
from math import cos, pi, sin, tan, tau
import random
from mathutils import Matrix, Vector
from armour import DOME, Block, Sheet, Shop, prism, rect
from gatehouse import DEEP, FLOOR, HULL, MID, PALE, band
from terminal import OXIDE, plate

DARK = (.030, .035, .040, 0)


END = dict(plate(300, DARK, 0), plain=True)


class Arc:
    """One straight length of a ring of N."""
    def __init__(self, R, N, gap=20):
        self.R, self.N, self.gap = R, N, gap
        self.c, self.s, self.t = cos(pi/N), sin(pi/N), tan(pi/N)

    def half(self, z):
        return (self.R+z)*self.t

    def ends(self, gap=None):
        x = self.R*self.t-(self.gap if gap is None else gap)/2/self.c
        return {'e0': ((-self.c, 0, -self.s), (-x, 0, 0), END), 'e1': ((self.c, 0, -self.s), (x, 0, 0), END)}


def length(shop, arc, loop, look, chamfer=26, span=None, gap=None):
    """Convex section, given as (z, y) corners against the clock with +Z to
    the right, drawn out along the ring or between two values of x."""
    planes = {}
    for i, (p, q) in enumerate(zip(loop, loop[1:]+loop[:1])):
        planes[i] = ((0, p[0]-q[0], q[1]-p[1]), (0, p[1], p[0]), look.get(i, look.get('*')))
    if span: planes.update({'e0': ((-1, 0, 0), (span[0], 0, 0), look.get('e', look.get('*'))), 'e1': ((1, 0, 0), (span[1], 0, 0), look.get('e', look.get('*')))})
    else: planes.update(arc.ends(gap))
    return Block(shop, planes, chamfer=chamfer)


def outer(shop, arc, z, low, high, recess, look):
    h = arc.half(z)
    band(shop, (-h, z), (h, z), (low, low), (high, high), recess, look, 1, None)


def inner(shop, arc, z, low, high, recess, look):
    h = arc.half(z)
    band(shop, (h, z), (-h, z), (low, low), (high, high), recess, look, 1, None)


def decks(warm=.6, **kw):
    look = dict(kind='strip', warm=warm, bay=(130, 300), decks=9, walk=60)
    look.update(kw)
    return look


def joint(shop, arc, loops):
    """Dark bulkhead behind the expansion gap at one end."""
    for loop in loops:
        z0, y0 = sum(p[0] for p in loop)/len(loop), sum(p[1] for p in loop)/len(loop)
        loop = [(z0+(z-z0)*.9, y0+(y-y0)*.9) for z, y in loop]
        for p, q in zip(loop, loop[1:]+loop[:1]):
            a, b = arc.half(p[0]), arc.half(q[0])
            shop.mass(DARK, [(a-40, p[1], p[0]), (a+40, p[1], p[0]), (b+40, q[1], q[0]), (b-40, q[1], q[0])])


def house(shop, x, z, w, d, y0, y1, warm, r):
    """City block: lit walls between corner piers, slabs and a roof."""
    lit = ('atrium' if r.random() < .6 else 'hotel') if r.random() < warm else ('glass' if r.random() < .5 else 'office')
    cut = min(w, d)*.1
    for sx, sz in ((0, 1), (1, 0), (0, -1), (-1, 0)):
        half, out = (w/2, d/2) if sz else (d/2, w/2)
        f = Sheet((sx, 0, sz), (x+sx*out, 0, z+sz*out))
        shop.mass(lit, [f.at(u, v, -1.5) for u, v in ((-half, y0), (half, y0), (half, y1), (-half, y1))])
        for s in (-1, 1): shop.bar(f, s*half-cut/2, s*half+cut/2, y0, y1, -3, .6, 'slate', upright=True)
        n = max(1, round((y1-y0)/44))
        for i in range(1, n):
            y = y0+(y1-y0)*i/n
            shop.bar(f, -half, half, y-1.4, y+1.4, -2, 1.5, 'pearl' if i % 3 else 'slate')
        shop.bar(f, -half-1, half+1, y1-7, y1+3, -2, 2, HULL)
    top = Sheet((0, 1, 0), (x, y1, z), (1, 0, 0))
    shop.block(top, -w/2, w/2, -d/2, d/2, -4, 1, MID, 'steel', 1.2)
    if min(w, d) > 46: shop.block(top, -w*.24, w*.2, -d*.2, d*.28, 0, r.uniform(7, 16), 'slate', 'steel', 1)


def avenue(shop, arc, y, half, reach, warm, r):
    """Sunken street along the crown: two lines of blocks and a lit tramway."""
    floor = length(shop, arc, [(-half, y-90), (half, y-90), (half, y), (-half, y)], {2: plate(260, FLOOR, 90)}, chamfer=0, gap=0)
    floor.build()
    top = Sheet((0, 1, 0), (0, y, 0), (1, 0, 0))
    edge = arc.half(0)-30
    for s in (-1, 1):
        x = -edge+r.uniform(10, 60)
        while x < edge-120:
            w = r.choice((70, 90, 120, 150, 190))
            if r.random() < .84:
                d = r.uniform(74, 120)
                h = reach*r.choice((.24, .3, .36, .45, .6))
                house(shop, x+w/2, s*(half-26-d/2), w, d, y, y+h, warm, r)
            x += w+r.choice((16, 22, 30, 54))
    # The tramway runs through every joint.
    end = arc.half(0)+2
    shop.block(top, -end, end, -17, 17, -2, 7, 'slate', 'steel', 1.5)
    for s in (-1, 1): shop.mass('gold' if warm > .5 else 'white', [(x, y+7.4, z) for x, z in ((-end, s*9-1.1), (-end, s*9+1.1), (end, s*9+1.1), (end, s*9-1.1))])
    return top


# ---- the equator: the city ring ------------------------------------------
KEEL = [(-2050, 0), (-2120, -180), (-1560, -900), (-560, -1500), (620, -1500), (1700, -760), (2330, -200), (2260, 0)]
CROWN_OUT = [(330, 330), (1900, 330), (2080, 380), (1780, 690), (900, 1090), (330, 1160)]
CROWN_IN = [(-1980, 330), (-330, 330), (-330, 1240), (-900, 1200), (-1820, 760), (-2140, 380)]
WRAP = [(-2230, -210), (-1650, -970), (-610, -1590), (680, -1590), (1800, -810), (2440, -210), (2440, 400), (1860, 790), (940, 1190), (330, 1320), (-420, 1370), (-960, 1290), (-1920, 840), (-2240, 420)]


def city(shop, arc, kind):
    r = random.Random(kind)
    warm = {'vault': .85, 'avenue': .7}.get(kind, .55)
    keel = length(shop, arc, KEEL, {'*': plate(420), 0: plate(200, DEEP, 0), 1: plate(420, MID), 2: plate(430, MID), 3: plate(430, MID), 4: plate(430, MID), 5: plate(420), 6: plate(200, PALE, 0), 7: plate(260, FLOOR, 0)}, chamfer=30)
    out = length(shop, arc, CROWN_OUT, {'*': plate(420), 0: plate(260, DEEP, 0), 1: plate(200, DEEP, 0), 5: None}, chamfer=26)
    inn = length(shop, arc, CROWN_IN, {'*': plate(440), 0: plate(260, DEEP, 0), 1: None, 5: plate(200, DEEP, 0)}, chamfer=26)
    if kind == 'field':
        # Heat rejection: both outer slopes carry recessed panels.
        for b, name, n in ((out, 3, 3), (inn, 3, 3)):
            for i in range(n):
                u = (i+.08)/n, (i+.92)/n
                y = sorted((p[1] for p in ((1780, 690), (900, 1090)))) if b is out else sorted((p[1] for p in ((-900, 1200), (-1820, 760))))
                a, c = y[0]+(y[1]-y[0])*.14, y[0]+(y[1]-y[0])*.86
                b.open(name, b.at(name, u[0], a), b.at(name, u[1], c), dict(kind='field', recess=26, cells=i != 1), 14)
    for b in (keel, out, inn): b.build()
    joint(shop, arc, (KEEL, CROWN_OUT, CROWN_IN))
    if kind == 'port': harbour(shop, arc, r)
    else: outer(shop, arc, 1960, 0, 330, 130, decks(warm))
    inner(shop, arc, -2030, 0, 330, 130, decks(warm))
    # Rail beam slung under the keel.
    h = arc.half(30)+2
    shop.box((0, -1995, 30), (0, 0, 1), (0, 1, 0), (1, 0, 0), (110, 70, 2*h), 'slate', 18)
    for x in (-.66, 0, .66):
        shop.box((x*h, -1730, 30), (0, 0, 1), (1, 0, 0), (0, 1, 0), (60, 130, 480), MID, 16)
    if kind in ('avenue', 'port', 'field'):
        for s, top, z in ((1, 1130, 330), (-1, 1205, -330)):
            (inner if s > 0 else outer)(shop, arc, z, 400, top, 34, decks(warm, walk=20, decks=11))
        avenue(shop, arc, 400, 330, 700, warm, r)
        for x in (-.52, .47):
            x *= arc.half(0)
            prism(shop, [(x-46, 372), (x+46, 372), (x+34, -372), (x-34, -372)], 1000, ((0, 1, .11), (0, 1052, 0)), 990, (4, 0, 4, 0), {'*': plate(180, HULL, 0), 1: None, 3: None, 'bottom': plate(180, DEEP, 0)}, chamfer=8).build()
    elif kind == 'vault': vault(shop, arc, warm)
    else:
        # Closed crown. Two slots of light mark the street below.
        length(shop, arc, [(-282, 960), (282, 960), (282, 1130), (-282, 1212)], {'*': plate(330), 0: None, 1: plate(200, DEEP, 0), 3: plate(200, DEEP, 0)}, chamfer=16).build()
        h = arc.half(0)+2
        for z0, z1 in ((-330, -282), (282, 330)): shop.mass('atrium', [(-h, 1010, z0), (-h, 1010, z1), (h, 1010, z1), (h, 1010, z0)])
    if kind == 'collar':
        length(shop, arc, WRAP, {'*': plate(300, PALE), 'e': plate(300, MID)}, chamfer=30, span=(-190, 190)).build()
        for z, y, hgt in ((-700, 1330, 520), (-560, 1350, 340)):
            shop.tube([(0, y, z), (0, y+hgt, z)], 26, 'alloy', 8)
            shop.tube([(0, y+hgt, z), (0, y+hgt+14, z)], 34, 'strobe', 8)
    if kind == 'port':
        for x, z, y1, half in ((-520, -900, 2050, 74), (-330, -1010, 1720, 54), (560, -960, 1880, 62)):
            blade(shop, x, z, 1130, y1, half)


def blade(shop, x, z, y0, y1, half):
    """Slim tower with its long side across the ring."""
    d = half*3.1
    plan = [(x-half*.3, z+d), (x+half*.3, z+d), (x+half, z+d*.5), (x+half, z-d*.7), (x+half*.4, z-d), (x-half*.4, z-d), (x-half, z-d*.7), (x-half, z+d*.5)]
    prism(shop, plan, y0, ((0, 1, .6), (0, y1, z-d)), y0-120, (7, 6, 1.6, 1.6, 1, 1.6, 1.6, 6), {'*': plate(210, HULL, 90, open=.5), 'bottom': None, 'top': plate(120, PALE, 0)}, chamfer=9).build()
    shop.tube([(x, y1-60, z-d*.7), (x, y1+170, z-d*.7)], 12, 'alloy', 6)
    shop.tube([(x, y1+170, z-d*.7), (x, y1+180, z-d*.7)], 20, 'strobe', 6)


def vault(shop, arc, warm):
    """Glazed hall over the avenue."""
    pts = [(330, 1130), (290, 1262), (165, 1356), (0, 1392), (-170, 1378), (-292, 1318), (-330, 1205)]
    end = arc.half(0)
    n = 14
    for (z0, y0), (z1, y1) in zip(pts, pts[1:]):
        shop.mass(DOME, [(-end, y0, z0), (end, y0, z0), (end, y1, z1), (-end, y1, z1)])
        out = Vector((0, z0-z1, y1-y0)).normalized()
        up = Vector((0, y1-y0, z1-z0))
        span, up = up.length+12, up.normalized()
        mid = Vector((0, (y0+y1)/2, (z0+z1)/2))
        for i in range(n+1):
            x = -end+30+(2*end-60)*i/n
            shop.box(mid+Vector((x, 0, 0))+out*2, (1, 0, 0), out, up, (15 if i % 7 else 46, 20 if i % 7 else 34, span), HULL if i % 7 else PALE, 3)
        shop.box((0, y0, z0), (0, 0, 1), (0, 1, 0), (1, 0, 0), (12, 12, 2*end), 'alloy', 2)


def harbour(shop, arc, r):
    """Open berths along the outer rim in place of the decks."""
    z, h = 1960, arc.half(1960)
    f = Sheet((0, 0, 1), (0, 0, z), (1, 0, 0))
    n = 6
    for i in range(n):
        x0, x1 = -h+2*h*i/n, -h+2*h*(i+1)/n
        shop.box(((x0), 165, z-60), (1, 0, 0), (0, 0, 1), (0, 1, 0), (56, 150, 350), HULL, 12)
        if i in (1, 4): shop.strip(f, rect(x0+28, x1-28, 0, 330), decks(.7, recess=130))
        else: shop.berth(f, rect(x0+28, x1-28, 6, 324), dict(recess=520, lamp='gold' if i % 2 else 'white'))
    shop.box((h, 165, z-60), (1, 0, 0), (0, 0, 1), (0, 1, 0), (56, 150, 350), HULL, 12)


# ---- the residence: a glazed hall that turns --------------------------------
LOFT = [(-420, 130), (1180, 130), (1330, 200), (1230, 470), (760, 690), (-260, 730), (-560, 640)]
FLOORS = [(-560, -640), (-260, -740), (760, -700), (1230, -480), (1330, -210), (1180, -130), (-420, -130)]
GLASS = [(-560, 640), (-900, 520), (-1170, 300), (-1300, 0), (-1170, -300), (-900, -520), (-560, -640)]
SHELL = tuple(c*.82 for c in PALE[:3])+(0,)


def habitat(shop, arc, kind):
    r = random.Random(kind)
    look = {'*': plate(360, SHELL), 0: plate(200, DEEP, 0), 1: plate(200, DEEP, 0), 6: None}
    top = length(shop, arc, LOFT, look, chamfer=22)
    low = length(shop, arc, FLOORS, {'*': plate(360, SHELL), 0: plate(360, MID), 1: plate(360, MID), 4: plate(200, DEEP, 0), 5: plate(200, DEEP, 0), 6: None}, chamfer=22)
    for b in (top, low): b.build()
    joint(shop, arc, (LOFT, FLOORS))
    outer(shop, arc, 1130, -130, 130, 90, decks(.75, walk=44))
    if kind == 'belt':
        # Closed length with the plant and the shafts to the hub.
        length(shop, arc, [(-1360, -330), (-960, -620), (-540, -730), (-540, 730), (-960, 620), (-1360, 330)], {'*': plate(340, SHELL), 2: None}, chamfer=22).build()
        length(shop, arc, [(-1430, -360), (-980, -700), (-280, -820), (800, -780), (1310, -530), (1420, -220), (1420, 220), (1310, 540), (800, 780), (-280, 820), (-980, 700), (-1430, 360)],
               {'*': plate(260, PALE), 'e': plate(260, MID)}, chamfer=24, span=(-150, 150)).build()
        return
    end, n = arc.half(-800), 15
    for (z0, y0), (z1, y1) in zip(GLASS, GLASS[1:]):
        a, b = arc.half(z0), arc.half(z1)
        shop.mass(DOME, [(-b, y1, z1), (b, y1, z1), (a, y0, z0), (-a, y0, z0)][::-1])
        up = Vector((0, y1-y0, z1-z0))
        span, up = up.length+16, up.normalized()
        out = Vector((0, -up.z, up.y))
        if out.z > 0: out = -out
        mid = Vector((0, (y0+y1)/2, (z0+z1)/2))
        for i in range(n+1):
            x = -end+24+(2*end-48)*i/n
            main = i % 5 == 0
            shop.box(mid+Vector((x, 0, 0))+out*4, (1, 0, 0), out, up, (54 if main else 13, 46 if main else 20, span), SHELL if main else 'alloy', 8 if main else 2)
        for t in (0, .33, .67):
            p = Vector((0, y0+(y1-y0)*t, z0+(z1-z0)*t))+out*3
            shop.box(p, out, up, (1, 0, 0), (16 if t else 40, 7 if t else 26, 2*(a+(b-a)*t)), 'alloy' if t else SHELL, 2)


# ---- the works: two slabs around one hot seam --------------------------------
MACHINE = [(-820, 90), (820, 90), (930, 210), (860, 520), (420, 760), (-420, 760), (-860, 520), (-930, 210)]
HOLD = [(-860, -60), (-930, -170), (-700, -620), (-200, -860), (200, -860), (700, -620), (930, -170), (860, -60)]


def works(shop, arc, kind):
    r = random.Random(kind)
    top = length(shop, arc, MACHINE, {'*': plate(330, MID), 0: plate(200, DEEP, 0), 1: plate(200, DEEP, 0), 7: plate(200, DEEP, 0), 4: plate(330, HULL)}, chamfer=20)
    low = length(shop, arc, HOLD, {'*': plate(330, MID), 0: plate(200, DEEP, 0), 6: plate(200, DEEP, 0), 7: plate(200, DEEP, 0)}, chamfer=20)
    if kind == 'slip':
        # Construction slips open through the lower flank.
        for name in (5, 1):
            for u0, u1 in ((.08, .33), (.375, .625), (.67, .92)):
                low.open(name, low.at(name, u0, -560), low.at(name, u1, -230), dict(kind='berth', recess=420, lamp='gold'), 14)
    joint(shop, arc, (MACHINE, HOLD))
    look = decks(.9, decks=12, walk=40)
    outer(shop, arc, 780, -60, 90, 80, look)
    inner(shop, arc, -780, -60, 90, 80, look)
    if kind == 'mill':
        # Heat sinks lie across the crown, thick enough to hold from orbit.
        h = arc.half(0)
        for i in range(6):
            x = -h+2*h*(i+.5)/6
            prism(shop, [(x-74, 860), (x+74, 860), (x+74, -860), (x-74, -860)], 500, 856, 480, (47, 7, 47, 7), {'*': plate(260, MID), 'top': plate(200, HULL, 0), 'bottom': None}, chamfer=12).build()
        for z in (-210, 210): shop.box((0, 762, z), (0, 0, 1), (0, 1, 0), (1, 0, 0), (120, 70, 2*h-60), 'slate', 20)
    if kind == 'store':
        for name in (3, 5):
            for u0, u1 in ((.06, .47), (.53, .94)):
                a, b = top.at(name, u0, 575), top.at(name, u1, 705)
                top.open(name, a, b, dict(kind='field', recess=24), 14)
    for b in (top, low): b.build()
    if kind == 'brace':
        wrap = [(z*1.1+(20 if z > 0 else -20), y*1.09) for z, y in HOLD[1:7]+MACHINE[2:]]
        length(shop, arc, wrap, {'*': plate(240, OXIDE), 'e': plate(240, MID)}, chamfer=20, span=(-130, 130)).build()


# ---- the catalogue ---------------------------------------------------------
# Reference radius, height, count and scale of each ring. Lengths are drawn
# for the ring named first; the small one below repeats those of the works.
RINGS = {
    'Equator': [(34800, 0, 108, 1, city, None)],
    'Residence': [(23800, 17800, 72, 1, habitat, ['belt']+['hall']*5)],
    'Works': [(28600, -16600, 84, 1, works, 'brace mill mill store slip mill store'.split()), (13100, -29700, 62, .625, works, 'brace store mill mill store slip'.split())],
}
SPANS = [(city, k) for k in ('hull', 'avenue', 'collar', 'field', 'vault', 'port')]+[(habitat, k) for k in ('belt', 'hall')]+[(works, k) for k in ('brace', 'mill', 'store', 'slip')]


def span(palette, index):
    """One pattern and its ring."""
    draw, kind = SPANS[index]
    R, y, N, *_ = next(q for rows in RINGS.values() for q in rows if q[4] is draw)
    shop = Shop('ring/'+kind, palette)
    # The ring line runs under the equator.
    if draw is city: shop.free = lambda p: abs(p.z-38) > 130 or not -2140 < p.y < -1980
    draw(shop, Arc(R, N), kind)
    return shop, R, N


def places(name):
    """Pattern index and frame of every length: columns X, Y, Z and origin."""
    for R, y, N, size, draw, order in RINGS[name]:
        base = next(q for q in RINGS[name] if q[4] is draw)
        stretch = R*tan(pi/N)/(base[0]*tan(pi/base[2]))
        for i in range(N):
            # The three terminals pass through the equator.
            if draw is city and i % 36 == 0: continue
            kind = order[i % len(order)] if order else pattern(i)
            c, s = cos(tau*i/N), sin(tau*i/N)
            yield SPANS.index((draw, kind)), Vector((c, 0, -s))*stretch, Vector((0, size, 0)), Vector((s, 0, c))*size, Vector((s*R, y, c*R))


def outline(shop, name):
    """Permanent shell of every length of one ring."""
    built = {}
    for index, x, y, z, o in places(name):
        if index not in built: built[index] = span(shop.palette, index)[0]
        m = Matrix((x, y, z)).transposed().to_4x4()
        m.translation = o
        shop.layers['shell'] += [(coat, [m @ Vector(p) for p in points]) for coat, points in built[index].layers['shell']]


def pattern(i):
    """City lengths come in quarters of six, each opened by a collar."""
    if i % 6 == 0: return 'collar'
    quarter = i//6 % 6
    return ('hull', 'avenue', 'avenue', 'vault', 'hull', 'field', 'port')[(i % 6*(1+quarter % 3)+quarter*2) % 7]
